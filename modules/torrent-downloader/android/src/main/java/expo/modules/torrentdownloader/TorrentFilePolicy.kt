package expo.modules.torrentdownloader

import java.util.Locale

/** Pure file classification and MIME policy; contains no Android state. */
internal object TorrentFilePolicy {
  fun categoryFor(name: String): String {
    val ext = name.substringAfterLast('.', "").lowercase(Locale.US)
    return when (ext) {
      "mp4", "mkv", "avi", "mov", "webm", "m4v", "flv", "ts", "3gp", "wmv" -> "videos"
      "mp3", "m4a", "flac", "wav", "ogg", "aac", "opus", "wma", "aiff" -> "songs"
      "jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif", "avif", "tif", "tiff" -> "images"
      else -> "files"
    }
  }
  fun mimeForName(name: String): String {
    val ext = name.substringAfterLast('.', "").lowercase(Locale.US)
    return when (ext) {
      "mp4", "m4v", "3gp" -> "video/mp4"
      "mkv" -> "video/x-matroska"
      "webm" -> "video/webm"
      "mov" -> "video/quicktime"
      "avi" -> "video/x-msvideo"
      "flv" -> "video/x-flv"
      "ts" -> "video/mp2t"
      "wmv" -> "video/x-ms-wmv"
      "mp3" -> "audio/mpeg"
      "m4a", "aac" -> "audio/mp4"
      "flac" -> "audio/flac"
      "wav" -> "audio/wav"
      "ogg", "opus" -> "audio/ogg"
      "wma" -> "audio/x-ms-wma"
      "aiff" -> "audio/aiff"
      "pdf" -> "application/pdf"
      "zip" -> "application/zip"
      "txt" -> "text/plain"
      "jpg", "jpeg" -> "image/jpeg"
      "png" -> "image/png"
      "webp" -> "image/webp"
      "gif" -> "image/gif"
      "bmp" -> "image/bmp"
      "heic", "heif" -> "image/heic"
      "avif" -> "image/avif"
      "tif", "tiff" -> "image/tiff"
      else -> "application/octet-stream"
    }
  }
}
