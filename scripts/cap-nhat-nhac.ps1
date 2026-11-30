$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$MusicDir = Join-Path $RootDir "music"
$DataDir = Join-Path $RootDir "data"
$CoversDir = Join-Path $DataDir "covers"
$CatalogPath = Join-Path $DataDir "catalog.json"

$AudioExts = @(".mp3", ".m4a", ".aac", ".ogg", ".opus", ".wav", ".flac", ".webm")

function Get-SyncSafeInt([byte[]]$buf, [int]$offset) {
    return (($buf[$offset] -band 0x7f) -shl 21) `
        -bor (($buf[$offset + 1] -band 0x7f) -shl 14) `
        -bor (($buf[$offset + 2] -band 0x7f) -shl 7) `
        -bor ($buf[$offset + 3] -band 0x7f)
}

function Get-UInt32BE([byte[]]$buf, [int]$offset) {
    return ([uint32]$buf[$offset] -shl 24) `
        -bor ([uint32]$buf[$offset + 1] -shl 16) `
        -bor ([uint32]$buf[$offset + 2] -shl 8) `
        -bor ([uint32]$buf[$offset + 3])
}

function Decode-Id3Text([byte]$enc, [byte[]]$payload) {
    if (-not $payload -or $payload.Length -eq 0) { return "" }
    $txt = ""
    if ($enc -eq 0) {
        $txt = [System.Text.Encoding]::UTF8.GetString($payload)
        if ($txt.Contains([char]0xFFFD)) {
            $txt = [System.Text.Encoding]::GetEncoding("ISO-8859-1").GetString($payload)
        }
    } elseif ($enc -eq 1) {
        if ($payload.Length -ge 2 -and $payload[0] -eq 0xFF -and $payload[1] -eq 0xFE) {
            $txt = [System.Text.Encoding]::Unicode.GetString($payload, 2, $payload.Length - 2)
        } elseif ($payload.Length -ge 2 -and $payload[0] -eq 0xFE -and $payload[1] -eq 0xFF) {
            $txt = [System.Text.Encoding]::BigEndianUnicode.GetString($payload, 2, $payload.Length - 2)
        } else {
            $txt = [System.Text.Encoding]::Unicode.GetString($payload)
        }
    } elseif ($enc -eq 2) {
        $txt = [System.Text.Encoding]::BigEndianUnicode.GetString($payload)
    } else {
        $txt = [System.Text.Encoding]::UTF8.GetString($payload)
    }
    return ($txt -replace "`0", "").Trim()
}

function Read-Id3v2([string]$filePath) {
    $res = @{ title = ""; artist = ""; album = "" }
    $fs = $null
    try {
        $fs = [System.IO.File]::OpenRead($filePath)
        $hdr = New-Object byte[] 10
        if ($fs.Read($hdr, 0, 10) -lt 10) { return $res }
        if ([System.Text.Encoding]::ASCII.GetString($hdr, 0, 3) -ne "ID3") { return $res }
        $major = $hdr[3]
        if ($major -lt 3 -or $major -gt 4) { return $res }

        $tagSize = Get-SyncSafeInt $hdr 6
        $toRead = [Math]::Min($tagSize, 2 * 1024 * 1024)
        $tagBuf = New-Object byte[] $toRead
        $readCount = $fs.Read($tagBuf, 0, $toRead)
        $offset = 0

        if (($hdr[5] -band 0x40) -ne 0 -and $readCount -ge 4) {
            if ($major -eq 3) {
                $offset += 4 + (Get-UInt32BE $tagBuf 0)
            } else {
                $offset += (Get-SyncSafeInt $tagBuf 0)
            }
        }

        while ($offset + 10 -le $readCount) {
            if ($tagBuf[$offset] -eq 0) { break }
            $frameId = [System.Text.Encoding]::ASCII.GetString($tagBuf, $offset, 4)
            if ($frameId -notmatch '^[A-Z0-9]{4}$') { break }

            $frameSize = if ($major -eq 4) { Get-SyncSafeInt $tagBuf ($offset + 4) } else { [int](Get-UInt32BE $tagBuf ($offset + 4)) }
            $offset += 10
            if ($frameSize -le 0 -or $offset + $frameSize -gt $readCount) { break }

            if ($frameId -in @("TIT2", "TPE1", "TALB") -and $frameSize -gt 1) {
                $enc = $tagBuf[$offset]
                $payload = New-Object byte[] ($frameSize - 1)
                [Array]::Copy($tagBuf, $offset + 1, $payload, 0, $frameSize - 1)
                $val = Decode-Id3Text $enc $payload
                if ($frameId -eq "TIT2" -and -not $res.title) { $res.title = $val }
                elseif ($frameId -eq "TPE1" -and -not $res.artist) { $res.artist = $val }
                elseif ($frameId -eq "TALB" -and -not $res.album) { $res.album = $val }
            }
            $offset += $frameSize
        }
    } catch {
        # Fallback to filename
    } finally {
        if ($fs) { $fs.Dispose() }
    }
    return $res
}

function Get-SlugId([string]$text) {
    $norm = $text.Normalize([System.Text.NormalizationForm]::FormD)
    $sb = New-Object System.Text.StringBuilder
    foreach ($ch in $norm.ToCharArray()) {
        $cat = [System.Globalization.CharUnicodeInfo]::GetUnicodeCategory($ch)
        if ($cat -ne [System.Globalization.UnicodeCategory]::NonSpacingMark) {
            if ($ch -eq [char]0x0111 -or $ch -eq [char]0x0110) {
                [void]$sb.Append('d')
            } else {
                [void]$sb.Append($ch)
            }
        }
    }
    $slug = ($sb.ToString().ToLower() -replace '[^a-z0-9]+', '-').Trim('-')
    if (-not $slug) { return "playlist" }
    return $slug
}

function Get-PlaylistName([string]$folderName) {
    $n = $folderName.Normalize([System.Text.NormalizationForm]::FormC).Trim()
    $stripped = ($n -replace '^\d+\s*[-_.]\s*', '').Trim()
    if (-not $stripped) { $stripped = $n }
    if (-not $stripped.Contains(" ") -and $stripped -match '[-_]') {
        $stripped = ($stripped -replace '[-_]+', ' ').Trim()
    }
    return $stripped
}

function Get-FilenameMeta([string]$fileName) {
    $base = [System.IO.Path]::GetFileNameWithoutExtension($fileName).Normalize([System.Text.NormalizationForm]::FormC).Trim()
    $clean = $base -replace '^\d{1,3}\s*[._-]\s*', ''
    $parts = $clean -split '\s+-\s+'
    if ($parts.Count -ge 2) {
        return @{
            artist = $parts[0].Trim()
            title  = ($parts[1..($parts.Count - 1)] -join ' - ').Trim()
        }
    }
    return @{
        artist = "Nhạc cá nhân"
        title  = if ($clean) { $clean } else { $base }
    }
}

function Get-Sha1Short([string]$text) {
    $sha = [System.Security.Cryptography.SHA1]::Create()
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($text)
    $hash = $sha.ComputeHash($bytes)
    $sha.Dispose()
    return ([BitConverter]::ToString($hash) -replace '-', '').ToLower().Substring(0, 12)
}

if (-not (Test-Path $MusicDir)) { New-Item -ItemType Directory -Force -Path $MusicDir | Out-Null }
if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory -Force -Path $DataDir | Out-Null }
if (-not (Test-Path $CoversDir)) { New-Item -ItemType Directory -Force -Path $CoversDir | Out-Null }

$playlists = New-Object System.Collections.ArrayList
$tracks = New-Object System.Collections.ArrayList

$folders = Get-ChildItem -Path $MusicDir -Directory | Where-Object { -not $_.Name.StartsWith(".") } | Sort-Object Name

function Process-MusicFolder([string]$folderPath, [string]$plId, [string]$plName, [string]$rawName) {
    $files = Get-ChildItem -Path $folderPath -File | Where-Object { $AudioExts -contains $_.Extension.ToLower() } | Sort-Object Name
    [long]$totalBytes = 0
    $count = 0

    foreach ($file in $files) {
        $totalBytes += $file.Length
        $count++
        $relPath = $file.FullName.Substring($RootDir.Length + 1).Replace('\', '/').Normalize([System.Text.NormalizationForm]::FormC)
        $id = Get-Sha1Short $relPath
        $fallback = Get-FilenameMeta $file.Name
        $id3 = if ($file.Extension.ToLower() -eq ".mp3") { Read-Id3v2 $file.FullName } else { @{ title = ""; artist = ""; album = "" } }

        $trackObj = [ordered]@{
            id           = $id
            title        = if ($id3.title) { $id3.title } else { $fallback.title }
            artist       = if ($id3.artist) { $id3.artist } else { $fallback.artist }
            album        = if ($id3.album) { $id3.album } else { $plName }
            playlistId   = $plId
            playlistName = $plName
            path         = $relPath
            size         = $file.Length
            cover        = $null
        }
        [void]$tracks.Add($trackObj)
    }

    [void]$playlists.Add([ordered]@{
        id         = $plId
        name       = $plName
        folder     = $rawName
        trackCount = $count
        totalBytes = $totalBytes
    })
}

foreach ($folder in $folders) {
    $plName = Get-PlaylistName $folder.Name
    $plId = Get-SlugId $folder.Name
    Process-MusicFolder $folder.FullName $plId $plName ($folder.Name.Normalize([System.Text.NormalizationForm]::FormC))
}

$rootFiles = Get-ChildItem -Path $MusicDir -File | Where-Object { $AudioExts -contains $_.Extension.ToLower() }
if ($rootFiles.Count -gt 0) {
    Process-MusicFolder $MusicDir "khac" "Chưa phân loại" "music"
}

[long]$allBytes = 0
foreach ($t in $tracks) { $allBytes += $t.size }

$catalog = [ordered]@{
    version     = 1
    generatedAt = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
    totalTracks = $tracks.Count
    totalBytes  = $allBytes
    playlists   = @($playlists)
    tracks      = @($tracks)
}

$json = $catalog | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($CatalogPath, $json + "`n", [System.Text.UTF8Encoding]::new($false))
Write-Output ("Da cap nhat catalog.json: {0} bai hat trong {1} playlist." -f $tracks.Count, $playlists.Count)
