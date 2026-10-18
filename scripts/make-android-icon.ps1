# Regenerates the Android adaptive icon foreground from assets/images/icon.png.
#
# Full-bleed: the logo's own outer navy margin is cropped away and the artwork is
# scaled to fill the entire 1024x1024 canvas, so no background plate is visible
# around it. Android still composites the layer over a background colour, but
# none of that colour is left on screen.
#
# Also writes icon-preview.png showing the result under the three masks launchers
# commonly apply (circle, squircle, rounded square) so the icon can be reviewed
# before spending a build.
param(
  [string]$Source = "E:\music\assets\images\icon.png",
  [string]$ForegroundOut = "E:\music\assets\images\android-icon-foreground.png",
  [string]$PreviewOut = "E:\music\assets\images\icon-preview.png",
  [int]$Threshold = 25
)

Add-Type -AssemblyName System.Drawing

$size = 1024
$argb = [System.Drawing.Imaging.PixelFormat]::Format32bppArgb
$hiQuality = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$src = New-Object System.Drawing.Bitmap($Source)

# --- locate the artwork inside the flat background colour --------------------
$bg = $src.GetPixel(3, 3)
$minX = $size; $maxX = -1; $minY = $size; $maxY = -1
for ($y = 0; $y -lt $size; $y++) {
  for ($x = 0; $x -lt $size; $x++) {
    $p = $src.GetPixel($x, $y)
    $d = [Math]::Abs($p.R - $bg.R) + [Math]::Abs($p.G - $bg.G) + [Math]::Abs($p.B - $bg.B)
    if ($d -gt $Threshold) {
      if ($x -lt $minX) { $minX = $x }
      if ($x -gt $maxX) { $maxX = $x }
      if ($y -lt $minY) { $minY = $y }
      if ($y -gt $maxY) { $maxY = $y }
    }
  }
}
if ($maxX -lt $minX -or $maxY -lt $minY) { throw "could not find artwork bounds" }

$crop = New-Object System.Drawing.Rectangle($minX, $minY, ($maxX - $minX + 1), ($maxY - $minY + 1))
$full = New-Object System.Drawing.Rectangle(0, 0, $size, $size)

# --- full-bleed foreground ----------------------------------------------------
$fg = New-Object System.Drawing.Bitmap($size, $size, $argb)
$g = [System.Drawing.Graphics]::FromImage($fg)
$g.InterpolationMode = $hiQuality
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.DrawImage($src, $full, $crop, [System.Drawing.GraphicsUnit]::Pixel)
$g.Dispose()
$fg.Save($ForegroundOut, [System.Drawing.Imaging.ImageFormat]::Png)

# --- preview sheet: circle / squircle / rounded square ------------------------
# Each mask is drawn into its own bitmap. Sharing one Graphics across several
# SetClip/ResetClip rounds left the later tiles empty.
$cell = 300
$sheet = New-Object System.Drawing.Bitmap(($cell * 3 + 80), ($cell + 40), $argb)
$sheetG = [System.Drawing.Graphics]::FromImage($sheet)
$sheetG.Clear([System.Drawing.Color]::FromArgb(255, 24, 24, 28))
$sheetG.Dispose()

function New-MaskPath {
  param([string]$Kind, [int]$Size)
  $path = [System.Drawing.Drawing2D.GraphicsPath]::new()
  if ($Kind -eq 'circle') {
    $path.AddEllipse(0, 0, $Size, $Size)
  } else {
    $radius = if ($Kind -eq 'squircle') { [int]($Size * 0.21) } else { [int]($Size * 0.11) }
    $path.AddArc(0, 0, $radius, $radius, 180, 90)
    $path.AddArc($Size - $radius, 0, $radius, $radius, 270, 90)
    $path.AddArc($Size - $radius, $Size - $radius, $radius, $radius, 0, 90)
    $path.AddArc(0, $Size - $radius, $radius, $radius, 90, 90)
    $path.CloseFigure()
  }
  return $path
}

$masks = @(
  @{ kind = 'circle';   offset = 20 },
  @{ kind = 'squircle'; offset = $cell + 40 },
  @{ kind = 'rounded';  offset = ($cell * 2) + 60 }
)

foreach ($mask in $masks) {
  $tile = New-Object System.Drawing.Bitmap($cell, $cell, $argb)
  $tg = [System.Drawing.Graphics]::FromImage($tile)
  $tg.Clear([System.Drawing.Color]::FromArgb(255, 24, 24, 28))
  $tg.InterpolationMode = $hiQuality
  $tg.SetClip((New-MaskPath -Kind $mask.kind -Size $cell))
  $tg.DrawImage($fg, [System.Drawing.Rectangle]::new(0, 0, $cell, $cell))
  $tg.Dispose()

  $place = [System.Drawing.Graphics]::FromImage($sheet)
  $place.DrawImage($tile, $mask.offset, 20)
  $place.Dispose()
  $tile.Dispose()
}

$fg.Dispose()
$sheet.Save($PreviewOut, [System.Drawing.Imaging.ImageFormat]::Png)
$sheet.Dispose()
$src.Dispose()

Write-Output "foreground: full-bleed, crop $($crop.Width)x$($crop.Height) -> ${size}x${size}"
Write-Output "preview:    $PreviewOut"
