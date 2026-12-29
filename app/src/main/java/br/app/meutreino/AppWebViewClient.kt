package br.app.meutreino

import android.net.Uri
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import java.io.ByteArrayInputStream

class AppWebViewClient(
    private val assetLoader: WebViewAssetLoader,
    private val onRendererGone: () -> Unit,
) : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
        !isAppUrl(request.url)

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        if (!isAppUrl(url)) return emptyResponse(403, "Forbidden")
        val response = assetLoader.shouldInterceptRequest(url) ?: return emptyResponse(404, "Not Found")
        AppOrigin.mimeTypeOverride(url.path)?.let { mimeType ->
            response.mimeType = mimeType
            response.encoding = "utf-8"
        }
        return response
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        onRendererGone()
        return true
    }

    private fun isAppUrl(url: Uri): Boolean = AppOrigin.isAppUrl(url.scheme, url.host)

    private fun emptyResponse(statusCode: Int, reason: String) =
        WebResourceResponse("text/plain", "utf-8", statusCode, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))
}
