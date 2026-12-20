package studio.kagami.tablet;

import android.util.Log;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

import java.util.HashMap;
import java.util.Map;

/**
 * 给 Capacitor 提供的本地页面补上 COOP / COEP 响应头。
 *
 * <p>为什么需要：Web Audio 侧的重活（ONNX 推理）走的是 WASM 多线程，
 * 而多线程 WASM 要求 {@code SharedArrayBuffer}；浏览器只在
 * {@code crossOriginIsolated === true} 时才交出这个能力，而它由
 * {@code Cross-Origin-Opener-Policy} + {@code Cross-Origin-Embedder-Policy}
 * 两个响应头决定。Capacitor 的本地服务默认不发这两个头，于是 App 内的
 * ORT 只能单线程跑——实测比多线程慢 3~4 倍（平板 htdemucs 14.6 分钟 vs 约 4 分钟）。
 *
 * <p>做法：继承 {@link BridgeWebViewClient}（保留 Capacitor 对页面导航、JS 注入、
 * 权限申请等全部原有行为），只在 {@code shouldInterceptRequest} 里给本地响应
 * 追加响应头。跨域请求（后端 API）返回 null，照常走网络栈，不受影响。
 */
public class CoopCoepWebViewClient extends BridgeWebViewClient {

    public CoopCoepWebViewClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        WebResourceResponse response = super.shouldInterceptRequest(view, request);
        if (response == null) {
            // 不是本地资源（比如后端 API），交还给网络栈
            return null;
        }
        try {
            Map<String, String> headers = new HashMap<>();
            if (response.getResponseHeaders() != null) {
                headers.putAll(response.getResponseHeaders());
            }
            headers.put("Cross-Origin-Opener-Policy", "same-origin");
            headers.put("Cross-Origin-Embedder-Policy", "require-corp");
            headers.put("Cross-Origin-Resource-Policy", "cross-origin");
            // 新机制：即使没有完全跨源隔离，页面明确声明自己需要隔离也能拿到 SharedArrayBuffer。
            // 前提是 MainActivity 里把来源加进了 Profile 的白名单。
            headers.put("Document-Isolation-Policy", "isolate-and-require-corp");
            response.setResponseHeaders(headers);
            if (request.isForMainFrame()) {
                Log.i("KagamiCoop", "main frame headers set for " + request.getUrl());
            }
        } catch (Exception e) {
            Log.w("KagamiCoop", "failed to set headers: " + e);
        }
        return response;
    }
}
