[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$ExePath,
    [Parameter(Mandatory = $true)][string]$InspectPath
)

# Reopens decks in the real app and checks the slide each one opens on
# (docs/HOST.md, "Reading positions"). LEANSLIDES_TEST_DATA_DIR keeps
# places.txt in a folder of its own, so the places of the person running this
# are neither read nor changed. The first slide drawn is read from
# --trace-timing.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ExePath = (Resolve-Path -LiteralPath $ExePath).Path
$InspectPath = (Resolve-Path -LiteralPath $InspectPath).Path
$work = Join-Path ([System.IO.Path]::GetTempPath()) ('leanslides-places-' + [guid]::NewGuid().ToString('N'))
$data = Join-Path $work 'data'
$places = Join-Path $data 'places.txt'
$deck = Join-Path $work 'talk.pptx'
New-Item -ItemType Directory -Path $data -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\..\docs\images\screenshot-source\community-garden-plan.pptx') -Destination $deck
$before = (Get-FileHash -LiteralPath $deck).Hash
$keys = (& $InspectPath --place-keys $deck) -split "`t"
$other = "1111111111111111`t-`t1`t1900000000"
$failures = 0

function Open-Deck([string]$Path, [int]$StayMs = 1500, [string]$DataDirectory = $data, [switch]$Kill) {
    $info = [System.Diagnostics.ProcessStartInfo]::new($ExePath)
    $stay = if ($Kill) { 60000 } else { $StayMs }
    $info.Arguments = '--trace-timing --exit-after-render={0} -- "{1}"' -f $stay, $Path
    $info.UseShellExecute = $false
    $info.RedirectStandardOutput = $true
    $info.EnvironmentVariables['LEANSLIDES_TEST_DATA_DIR'] = $DataDirectory
    $process = [System.Diagnostics.Process]::Start($info)
    $slides = [System.Collections.Generic.List[int]]::new()
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    $line = $process.StandardOutput.ReadLineAsync()
    $killAt = $null
    while ([DateTime]::UtcNow -lt $deadline) {
        if ($killAt -and [DateTime]::UtcNow -ge $killAt) { Stop-Process -Id $process.Id -Force; break }
        if (-not $line.Wait(100)) { continue }
        if ($null -eq $line.Result) { break }
        if ($line.Result -match '^LEANSLIDES_TIMING rendered \d+ .*\bslide=(\d+)') {
            $slides.Add([int]$Matches[1])
            if ($Kill) { $killAt = [DateTime]::UtcNow.AddMilliseconds($StayMs) }
        }
        $line = $process.StandardOutput.ReadLineAsync()
    }
    if (-not $process.WaitForExit(15000)) { Stop-Process -Id $process.Id -Force; throw "LeanSlides did not close: $Path" }
    @($slides)
}

function Check([string]$Name, $Actual, $Expected) {
    if ("$Actual" -ceq "$Expected") { Write-Host "ok $Name" }
    else { Write-Host "FAIL ${Name}: expected '$Expected', got '$Actual'"; $script:failures += 1 }
}

function Set-Places([string[]]$Lines) {
    [System.IO.File]::WriteAllText($places, (($Lines -join "`n") + "`n"))
}

function Get-LastPlace {
    if (-not (Test-Path -LiteralPath $places)) { return '' }
    $lines = @([System.IO.File]::ReadAllText($places) -split "`n" | Where-Object { $_ })
    if ($lines.Count -eq 0) { return '' }
    (($lines[-1] -split "`t")[0..2]) -join ' '
}

try {
    Check 'a deck not seen before opens on its first slide' (Open-Deck $deck) '0'
    Check 'and leaves nothing behind until another slide is shown' (Test-Path -LiteralPath $places) 'False'

    $mine = "{0}`t{1}`t3`t1800000000" -f $keys[0], $keys[1]
    Set-Places $mine, $other
    Check 'a deck reopens on the slide it was left on, and draws no other first' (Open-Deck $deck) '3'
    Check 'its place is then the newest one' (Get-LastPlace) ('{0} {1} 3' -f $keys[0], $keys[1])
    Check 'no half-written file stays behind' (Test-Path -LiteralPath "$places.new") 'False'

    Set-Places $mine, $other
    Check 'a deck closed at once' (Open-Deck $deck -StayMs 0) '3'
    Check 'still has its place saved' (Get-LastPlace) ('{0} {1} 3' -f $keys[0], $keys[1])

    Set-Places $mine, $other
    Check 'a deck in an app that is ended by force' (Open-Deck $deck -StayMs 1500 -Kill) '3'
    Check 'has its place saved by then' (Get-LastPlace) ('{0} {1} 3' -f $keys[0], $keys[1])

    $copy = Join-Path $work 'other folder\renamed.pptx'
    New-Item -ItemType Directory -Path (Split-Path -Parent $copy) | Out-Null
    Copy-Item -LiteralPath $deck -Destination $copy
    Set-Places $mine
    Check 'a moved and renamed deck keeps its place' (Open-Deck $copy) '3'

    Set-Places ("2222222222222222`t{0}`t1`t1800000000" -f $keys[1])
    Check 'an edited deck opens near where it was left' (Open-Deck $deck) '1'

    Set-Places ("{0}`t{1}`t40`t1800000000" -f $keys[0], $keys[1])
    Check 'a place past the end opens the last slide' (Open-Deck $deck) '4'

    [System.IO.File]::WriteAllBytes($places, [byte[]](0..255))
    Check 'a damaged file does not stop a deck from opening' (Open-Deck $deck) '0'

    $blocked = Join-Path $work 'not-a-folder'
    [System.IO.File]::WriteAllText($blocked, 'x')
    Check 'nor does a place that cannot be written' (Open-Deck $deck -DataDirectory $blocked) '0'

    Check 'the deck itself was not written to' (Get-FileHash -LiteralPath $deck).Hash $before
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
if ($failures) { throw "$failures checks failed." }
