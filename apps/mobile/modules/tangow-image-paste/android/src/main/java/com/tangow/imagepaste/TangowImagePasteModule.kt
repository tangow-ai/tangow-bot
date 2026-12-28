package com.tangow.imagepaste

import android.content.ClipData
import android.widget.EditText
import androidx.core.view.ContentInfoCompat
import androidx.core.view.ViewCompat
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class TangowImagePasteModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TangowImagePaste")
    Events("onImagePaste")

    AsyncFunction("setEnabled") { viewTag: Int, enabled: Boolean ->
      val field = appContext.findView<EditText>(viewTag) ?: return@AsyncFunction
      if (!enabled) {
        ViewCompat.setOnReceiveContentListener(field, null, null)
        return@AsyncFunction
      }
      ViewCompat.setOnReceiveContentListener(field, arrayOf("image/*")) { _, content ->
        if (content.source != ContentInfoCompat.SOURCE_CLIPBOARD || !field.isEnabled || field.keyListener == null) {
          return@setOnReceiveContentListener content
        }
        val clip = content.clip
        val items = (0 until clip.itemCount).map(clip::getItemAt)
        val images = items.mapNotNull { item ->
          val uri = item.uri?.takeIf { it.scheme == "content" } ?: return@mapNotNull null
          val type = runCatching { field.context.contentResolver.getType(uri) }.getOrNull()
          if (type?.startsWith("image/") != true) return@mapNotNull null
          mapOf("uri" to uri.toString(), "mimeType" to type)
        }
        if (images.isEmpty()) return@setOnReceiveContentListener content
        sendEvent("onImagePaste", mapOf("viewTag" to viewTag, "images" to images))

        // Return only explicit text so EditText never inserts a content URI as a caption.
        val text = items.mapNotNull { it.text }.joinToString("\n")
        if (text.isEmpty()) null else ContentInfoCompat.Builder(content)
          .setClip(ClipData.newPlainText(null, text))
          .build()
      }
    }.runOnQueue(Queues.MAIN)
  }
}
