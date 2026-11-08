package expo.modules.recentfiles

import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Android-only helper for the Files tab.
 *
 * Android has no runtime permission that grants broad document access. The
 * user has to enable "All files access" in system settings; once that is on,
 * MediaStore.Files exposes every indexed file on the primary shared volume.
 */
class RecentFilesModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("RecentFiles")

    Function("isGranted") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
        // The all-files model only exists on Android 11+.
        false
      } else {
        Environment.isExternalStorageManager()
      }
    }

    Function("openSettings") {
      val context = appContext.reactContext ?: return@Function Unit

      val primary = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
          data = Uri.parse("package:${context.packageName}")
        }
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
          data = Uri.parse("package:${context.packageName}")
        }
      }
      primary.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

      try {
        context.startActivity(primary)
      } catch (_: Exception) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          val fallback = Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          try {
            context.startActivity(fallback)
          } catch (_: Exception) {
            // Nothing else we can open; the UI keeps its manual retry button.
          }
        }
      }
    }

    AsyncFunction("listRecentFiles") { extensions: List<String>, limit: Int ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !Environment.isExternalStorageManager()) {
        return@AsyncFunction emptyList<Map<String, Any?>>()
      }
      queryRecentFiles(extensions, limit)
    }
  }

  private fun queryRecentFiles(extensions: List<String>, limit: Int): List<Map<String, Any?>> {
    val context = appContext.reactContext ?: return emptyList()
    val normalized = extensions
      .map { it.trim().lowercase().removePrefix(".") }
      .filter { it.isNotEmpty() }
      .distinct()

    if (limit <= 0) {
      return emptyList()
    }

    val collection = MediaStore.Files.getContentUri("external")
    val projection = arrayOf(
      MediaStore.Files.FileColumns._ID,
      MediaStore.Files.FileColumns.DISPLAY_NAME,
      MediaStore.Files.FileColumns.MIME_TYPE,
      MediaStore.Files.FileColumns.SIZE,
      MediaStore.Files.FileColumns.DATE_MODIFIED,
      MediaStore.Files.FileColumns.RELATIVE_PATH,
      MediaStore.Files.FileColumns.DATA
    )
    // Documents only: MediaStore also indexes photos, music, videos and
    // archives, and the Files tab must never show them. Files with a null MIME
    // type still pass so an older index entry is not lost; JavaScript filters
    // those by extension.
    val mimeColumn = MediaStore.Files.FileColumns.MIME_TYPE
    val documentClause = "(" +
      "$mimeColumn IS NULL OR (" +
      "$mimeColumn NOT LIKE 'image/%' AND " +
      "$mimeColumn NOT LIKE 'audio/%' AND " +
      "$mimeColumn NOT LIKE 'video/%' AND " +
      "$mimeColumn NOT LIKE '%zip%' AND " +
      "$mimeColumn NOT LIKE '%rar%' AND " +
      "$mimeColumn NOT LIKE '%7z%' AND " +
      "$mimeColumn NOT LIKE '%compressed%' AND " +
      "$mimeColumn NOT LIKE '%tar%'" +
      "))"
    // No extension list means every document type; the filter is kept so a
    // future caller can still ask for a narrower slice.
    val extensionClause = if (normalized.isEmpty()) {
      null
    } else {
      normalized.joinToString(" OR ", prefix = "(", postfix = ")") {
        "${MediaStore.Files.FileColumns.DISPLAY_NAME} LIKE ?"
      }
    }
    val selection = if (extensionClause == null) {
      documentClause
    } else {
      "$documentClause AND $extensionClause"
    }
    val selectionArgs = if (normalized.isEmpty()) {
      null
    } else {
      normalized.map { "%.$it" }.toTypedArray()
    }
    val sortOrder = "${MediaStore.Files.FileColumns.DATE_MODIFIED} DESC"

    val result = mutableListOf<Map<String, Any?>>()
    try {
      context.contentResolver
        .query(collection, projection, selection, selectionArgs, sortOrder)
        ?.use { cursor ->
          val idColumn = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns._ID)
          val nameColumn = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.DISPLAY_NAME)
          val mimeColumn = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MIME_TYPE)
          val sizeColumn = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.SIZE)
          val modifiedColumn = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.DATE_MODIFIED)
          val relativeColumn = cursor.getColumnIndex(MediaStore.Files.FileColumns.RELATIVE_PATH)
          val dataColumn = cursor.getColumnIndex(MediaStore.Files.FileColumns.DATA)

          while (cursor.moveToNext() && result.size < limit) {
            val id = cursor.getLong(idColumn)
            val name = cursor.getString(nameColumn) ?: continue
            val mime = if (cursor.isNull(mimeColumn)) null else cursor.getString(mimeColumn)
            val size = if (cursor.isNull(sizeColumn)) 0L else cursor.getLong(sizeColumn)
            // MediaStore stores DATE_MODIFIED in seconds; JS expects milliseconds.
            val modifiedAt = if (cursor.isNull(modifiedColumn)) {
              0L
            } else {
              cursor.getLong(modifiedColumn) * 1000L
            }
            val relative = if (relativeColumn >= 0 && !cursor.isNull(relativeColumn)) {
              cursor.getString(relativeColumn)
            } else {
              null
            }
            val data = if (dataColumn >= 0 && !cursor.isNull(dataColumn)) {
              cursor.getString(dataColumn)
            } else {
              null
            }

            result.add(
              mapOf(
                "uri" to ContentUris.withAppendedId(collection, id).toString(),
                "name" to name,
                "mimeType" to mime,
                "size" to size,
                "modifiedAt" to modifiedAt,
                "folder" to folderName(relative, data)
              )
            )
          }
        }
    } catch (_: Exception) {
      // A revoked permission or a provider hiccup must not crash the tab.
      return emptyList()
    }
    return result
  }

  private fun folderName(relativePath: String?, dataPath: String?): String {
    val fromRelative = relativePath?.trim('/')?.takeIf { it.isNotEmpty() }
    if (fromRelative != null) {
      return fromRelative
    }

    val parent = dataPath?.substringBeforeLast('/', "")?.takeIf { it.isNotEmpty() }
    val name = parent?.substringAfterLast('/')?.takeIf { it.isNotEmpty() }
    return when (name) {
      null, "0", "emulated" -> "Internal storage"
      else -> name
    }
  }
}
