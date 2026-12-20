<#
.SYNOPSIS
    Extract active WorkBuddy accessToken from running official Windows client process memory and merge into ~/.dsh/workbuddy/accounts.json.

.DESCRIPTION
    Compatible with both PowerShell 7+ (pwsh) and Windows PowerShell 5.1 (powershell.exe).
    Scans readable committed memory pages of WorkBuddy-app / WorkBuddy processes for JWTs issued by
    workbuddy.cn/auth/realms/copilot, deduplicates by uid (preferring typ=Bearer over typ=Offline,
    then furthest exp), optionally filters to the currently signed-in desktop account (-CurrentOnly),
    and writes into ~/.dsh/workbuddy/accounts.json.
#>
[CmdletBinding()]
param(
    [switch]$Import,
    [switch]$Replace,
    [int[]]$ProcessId,
    [switch]$NoVerify,
    [switch]$Json,
    [switch]$CurrentOnly
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$DshHome    = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $HOME '.dsh' }
$WbHome     = if ($env:WORKBUDDY_HOME) { $env:WORKBUDDY_HOME } else { Join-Path $HOME '.workbuddy' }
$StorePath  = Join-Path $DshHome 'workbuddy\accounts.json'
$PoolHealth = 'http://127.0.0.1:18765/v2/health'
$BaseUrl    = 'https://copilot.tencent.com/v2'
$BillingUrl = 'https://copilot.tencent.com/billing/meter/get-user-resource-summary'
$Utf8NoBom  = New-Object System.Text.UTF8Encoding($false)

$IssuerRx   = 'workbuddy\.cn/auth/realms/copilot'
$JwtRx      = 'eyJ[A-Za-z0-9_\-]{20,}\.eyJ[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{10,}'

if (-not ('WbProMemScan' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

public class WbProMemScan {
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, int size, out IntPtr read);
    [DllImport("kernel32.dll")] static extern int VirtualQueryEx(IntPtr h, IntPtr addr, out MEMORY_BASIC_INFORMATION mbi, int len);

    [StructLayout(LayoutKind.Sequential)]
    public struct MEMORY_BASIC_INFORMATION {
        public IntPtr BaseAddress;
        public IntPtr AllocationBase;
        public int AllocationProtect;
        public IntPtr RegionSize;
        public int State;
        public int Protect;
        public int Type;
    }

    public static List<string> Scan(int pid, string pattern, int maxHits) {
        var found = new List<string>();
        var seen = new HashSet<string>();
        IntPtr h = OpenProcess(0x0410, false, pid);
        if (h == IntPtr.Zero) return found;
        var rx = new Regex(pattern, RegexOptions.Compiled);
        var latin1 = Encoding.GetEncoding(28591);
        int mbiSize = Marshal.SizeOf(typeof(MEMORY_BASIC_INFORMATION));
        IntPtr cur = IntPtr.Zero;
        byte[] buf = new byte[4 * 1024 * 1024];
        while (true) {
            MEMORY_BASIC_INFORMATION mbi;
            if (VirtualQueryEx(h, cur, out mbi, mbiSize) == 0) break;
            long baseAddr = mbi.BaseAddress.ToInt64();
            long size = mbi.RegionSize.ToInt64();
            bool readable = (mbi.State == 0x1000)
                && ((mbi.Protect & 0x02) != 0 || (mbi.Protect & 0x04) != 0
                 || (mbi.Protect & 0x20) != 0 || (mbi.Protect & 0x40) != 0)
                && (mbi.Protect & 0x100) == 0;
            if (readable && size > 0 && size < 1024L * 1024 * 1024) {
                long off = 0;
                while (off < size) {
                    int chunk = (int)Math.Min((long)buf.Length, size - off);
                    IntPtr got;
                    if (ReadProcessMemory(h, new IntPtr(baseAddr + off), buf, chunk, out got) && got.ToInt64() > 0) {
                        int n = (int)got.ToInt64();
                        string s = latin1.GetString(buf, 0, n);
                        foreach (Match m in rx.Matches(s)) {
                            if (seen.Add(m.Value)) {
                                found.Add(m.Value);
                                if (found.Count >= maxHits) { CloseHandle(h); return found; }
                            }
                        }
                    }
                    off += chunk;
                }
            }
            cur = new IntPtr(baseAddr + size);
            if (baseAddr + size <= 0) break;
        }
        CloseHandle(h);
        return found;
    }
}
'@
}

function ConvertFrom-B64Url([string]$Text) {
    $t = $Text.Replace('-', '+').Replace('_', '/')
    switch ($t.Length % 4) {
        2 { $t += '==' }
        3 { $t += '=' }
    }
    [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($t))
}

function Get-JwtPayload([string]$Token) {
    try { ConvertFrom-B64Url ($Token.Split('.')[1]) | ConvertFrom-Json } catch { $null }
}

function Get-Sha256Hex([string]$Text) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Text)) | ForEach-Object { $_.ToString('x2') }) -join ''
    } finally { $sha.Dispose() }
}

function Test-TokenLive($Account) {
    $headers = @{
        authorization    = "Bearer $($Account.token)"
        'content-type'   = 'application/json'
        accept           = 'application/json'
        'x-ide-type'     = 'WorkBuddy'
        'x-ide-name'     = 'WorkBuddy'
        'x-user-id'      = [string]$Account.uid
        'x-product'      = [string]$Account.product
        'x-private-data' = 'true'
        'user-agent'     = 'WorkBuddy/5.13.2 WorkBuddy/5.13.2'
    }
    try {
        $r = Invoke-WebRequest -Uri $BillingUrl -Method Post -Body '{}' -Headers $headers -UseBasicParsing -TimeoutSec 25
        if ($r.StatusCode -ne 200) { return @{ ok = $false; detail = "HTTP $($r.StatusCode)" } }
        $pkg = ($r.Content | ConvertFrom-Json).data.Packages | Select-Object -First 1
        if ($null -eq $pkg) { return @{ ok = $true; detail = 'OK' } }
        $remain = [double]$pkg.CycleRemainCapacity
        $total  = [double]$pkg.CycleTotalCapacity
        return @{ ok = $true; detail = "remain $([math]::Round($remain,2)) / $([math]::Round($total,0))" }
    } catch {
        $status = $null
        if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
            $status = [int]$_.Exception.Response.StatusCode
        }
        if ($null -ne $status) { return @{ ok = $false; detail = "HTTP $status" } }
        return @{ ok = $false; detail = $_.Exception.Message }
    }
}

function Read-Store {
    if (-not (Test-Path -LiteralPath $StorePath)) { return @{ version = 1; updatedAt = 0; accounts = @() } }
    try {
        $text = [IO.File]::ReadAllText($StorePath, $Utf8NoBom)
        $raw = $text | ConvertFrom-Json
        if ($null -eq $raw -or -not ($raw.PSObject.Properties.Name -contains 'accounts')) {
            return @{ version = 1; updatedAt = 0; accounts = @() }
        }
        $ts = if ($null -ne $raw.updatedAt) { [int64]$raw.updatedAt } else { 0 }
        return @{ version = 1; updatedAt = $ts; accounts = @($raw.accounts) }
    } catch {
        if (-not $Json) { Write-Warning "accounts.json parse failed: $($_.Exception.Message)" }
        return @{ version = 1; updatedAt = 0; accounts = @() }
    }
}

function Write-Store($Store) {
    $dir = Split-Path $StorePath -Parent
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $json = $Store | ConvertTo-Json -Depth 8
    $tmp  = "$StorePath.$(Get-Random).tmp"
    [IO.File]::WriteAllText($tmp, $json, $Utf8NoBom)
    Move-Item -LiteralPath $tmp -Destination $StorePath -Force
}

if (-not $Json) { Write-Host 'Scanning WorkBuddy process memory...' -ForegroundColor DarkGray }

$procs = if ($ProcessId) {
    $ProcessId | ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }
} else {
    Get-Process -Name 'WorkBuddy-app', 'WorkBuddy' -ErrorAction SilentlyContinue
}
$procs = @($procs | Where-Object { $_ })

if ($procs.Count -eq 0) {
    [Console]::Error.WriteLine('WorkBuddy process not found. Please launch the official WorkBuddy client and sign in first.')
    exit 1
}

$candidates = @{}
foreach ($p in $procs) {
    try {
        foreach ($jwt in [WbProMemScan]::Scan($p.Id, $JwtRx, 40)) {
            if ($candidates.ContainsKey($jwt)) { continue }
            $payload = Get-JwtPayload $jwt
            if ($null -eq $payload) { continue }
            if ($payload.iss -notmatch $IssuerRx) { continue }
            if ($payload.typ -ne 'Bearer' -and $payload.aud -ne 'account') { continue }
            if (-not $payload.sub) { continue }
            $candidates[$jwt] = $payload
        }
    } catch {
        if (-not $Json) { Write-Warning "PID $($p.Id) scan failed: $($_.Exception.Message)" }
    }
}

if ($candidates.Count -eq 0) {
    [Console]::Error.WriteLine('No token found in WorkBuddy memory. Open any chat in the official client to trigger a request, then retry.')
    exit 1
}

if ($CurrentOnly) {
    $authFile = Join-Path $WbHome 'auth\workbuddy-desktop.info'
    if (-not (Test-Path -LiteralPath $authFile)) {
        [Console]::Error.WriteLine('Official client is not signed in (workbuddy-desktop.info not found).')
        exit 1
    }
    $authState = ([IO.File]::ReadAllText($authFile, $Utf8NoBom)) | ConvertFrom-Json
    $currentUid = [string]$authState.account.uid
    if (-not $authState.auth -or -not $currentUid) {
        [Console]::Error.WriteLine('Official client is not signed in. Please sign in first.')
        exit 1
    }
    foreach ($key in @($candidates.Keys)) {
        if ([string]$candidates[$key].sub -ne $currentUid) { $candidates.Remove($key) }
    }
    if ($candidates.Count -eq 0) {
        [Console]::Error.WriteLine("Token for active account ($currentUid) not yet in memory; click a chat in the official client and retry.")
        exit 1
    }
}

$byUid = @{}
function Get-TokenRank($payload) {
    if ([string]$payload.typ -eq 'Bearer') { return 1 }
    return 0
}
foreach ($jwt in $candidates.Keys) {
    $pl = $candidates[$jwt]
    $uid = [string]$pl.sub
    $old = if ($byUid.ContainsKey($uid)) { $byUid[$uid] } else { $null }
    $better = ($null -eq $old) `
        -or ((Get-TokenRank $pl) -gt (Get-TokenRank $old)) `
        -or (((Get-TokenRank $pl) -eq (Get-TokenRank $old)) -and ([int64]$pl.exp -gt [int64]$old.exp))
    if ($better) {
        $byUid[$uid] = $pl
        $byUid[$uid] | Add-Member -NotePropertyName '__token' -NotePropertyValue $jwt -Force
    }
}

$recordsList = [System.Collections.Generic.List[object]]::new()
foreach ($uid in $byUid.Keys) {
    $pl    = $byUid[$uid]
    $token = $pl.__token
    $exp   = [datetimeoffset]::FromUnixTimeSeconds([int64]$pl.exp).ToLocalTime()

    $account = [ordered]@{
        uid      = $uid
        token    = $token
        product  = 'personal'
        name     = if ($pl.nickname) { [string]$pl.nickname } else { 'WorkBuddy' }
        nickname = [string]$pl.nickname
        phone    = [string]$pl.preferred_username
        expires  = $exp
        live     = $null
        detail   = $null
    }

    if (-not $NoVerify) {
        $v = Test-TokenLive $account
        $account.live   = $v.ok
        $account.detail = $v.detail
    }
    [void]$recordsList.Add([pscustomobject]$account)
}

$records = @($recordsList | Sort-Object { -$_.expires.ToUnixTimeSeconds() })

if ($Json) {
    $jsonOut = @($records | ForEach-Object {
        [pscustomobject]@{
            uid       = $_.uid
            name      = $_.name
            phone     = $_.phone
            expires   = $_.expires.ToString('yyyy-MM-dd HH:mm')
            live      = $_.live
            detail    = $_.detail
            tokenHead = $_.token.Substring(0, 24) + '...'
        }
    })
    $jsonOut | ConvertTo-Json -Depth 4
    if (-not $Import) { exit 0 }
}

if (-not $Json) {
    Write-Host ''
    Write-Host "Found $($records.Count) account(s):" -ForegroundColor Cyan
    foreach ($r in $records) {
        $liveMark = if ($null -eq $r.live) { '(unverified)' } elseif ($r.live) { 'OK' } else { "FAIL: $($r.detail)" }
        Write-Host "  $($r.name)  uid=$($r.uid)  exp=$($r.expires.ToString('yyyy-MM-dd HH:mm'))  $liveMark"
    }
}

if (-not $Import) {
    Write-Host 'Dry run only. Pass -Import to write accounts.json.' -ForegroundColor DarkGray
    exit 0
}

$store   = Read-Store
$now     = [int64][datetimeoffset]::UtcNow.ToUnixTimeMilliseconds()
$keep    = [System.Collections.Generic.List[object]]::new()
if (-not $Replace) {
    foreach ($item in @($store.accounts)) {
        if ($null -ne $item) { [void]$keep.Add($item) }
    }
}
$before  = $keep.Count
$added   = [System.Collections.Generic.List[string]]::new()
$updated = [System.Collections.Generic.List[string]]::new()

foreach ($r in $records) {
    if ($r.live -eq $false) {
        if (-not $Json) { Write-Warning "Skip $($r.name) ($($r.uid)): $($r.detail)" }
        continue
    }
    $existing = $keep | Where-Object { $_.uid -eq $r.uid } | Select-Object -First 1
    if ($existing -and $existing.id) {
        $id = [string]$existing.id
    } else {
        $digest = Get-Sha256Hex "$($r.token)|$($r.uid)"
        $id     = $digest.Substring(0, 8)
    }
    $createdAt = if ($existing -and $null -ne $existing.createdAt) { [int64]$existing.createdAt } else { $now }
    $entry = [ordered]@{
        id            = $id
        route         = "wb-$id"
        credentialRef = "WORKBUDDY_WB_$($id.ToUpper())_API_KEY"
        name          = $r.name
        token         = $r.token
        uid           = $r.uid
        enterpriseId  = $null
        product       = 'personal'
        baseURL       = $BaseUrl
        modelFilter   = $null
        createdAt     = $createdAt
        lastTest      = $null
    }
    if ($existing) {
        for ($i = $keep.Count - 1; $i -ge 0; $i--) {
            if ([string]$keep[$i].uid -eq [string]$r.uid) { $keep.RemoveAt($i) }
        }
        [void]$updated.Add($r.name)
    } else {
        [void]$added.Add($r.name)
    }
    [void]$keep.Add([pscustomobject]$entry)
}

$store.accounts  = @($keep.ToArray())
$store.updatedAt = $now
Write-Store $store

if (-not $Json) {
    Write-Host ''
    Write-Host "Saved $StorePath (total $($keep.Count), was $before)" -ForegroundColor Green
    if ($added.Count -gt 0)   { Write-Host "  Added:   $($added -join ', ')" }
    if ($updated.Count -gt 0) { Write-Host "  Updated: $($updated -join ', ')" }
    try {
        $h = Invoke-WebRequest -Uri $PoolHealth -UseBasicParsing -TimeoutSec 5
        $info = $h.Content | ConvertFrom-Json
        Write-Host "  Pool members: $($info.members)" -ForegroundColor DarkGray
    } catch {
        Write-Host '  Pool not listening on 18765 yet (will load on next DSH start).' -ForegroundColor DarkGray
    }
}
