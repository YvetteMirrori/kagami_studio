package studio.kagami.tablet;

import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 搜索同一局域网/热点里开启主机模式的 Kagami 电脑。
 *
 * <p>协议见 server/app/collab/discovery.py：平板向 UDP 18767 广播探测包，
 * 主机网关用同一个 socket 单播回复 host 信息。选 UDP 广播而不是 mDNS，是为了
 * 在 Windows 热点、手机热点、普通家用路由器上都稳定，并且只由两端自己控制。
 *
 * <p>注意这是局域网发现，不做跨网络穿透；Tailscale/虚拟局域网等场景请用邀请
 * 二维码、手动地址或浏览器访客链接。
 */
@CapacitorPlugin(name = "LanDiscovery")
public class LanDiscoveryPlugin extends Plugin {

    private static final String TAG = "KagamiLanDiscovery";
    private static final int DISCOVERY_PORT = 18767;
    private static final String PROBE = "{\"kagami\":\"collab.discover\",\"v\":1}";

    @PluginMethod
    public void discover(PluginCall call) {
        int timeoutMs = call.getInt("timeoutMs", 2500);
        if (timeoutMs < 500) timeoutMs = 500;
        if (timeoutMs > 8000) timeoutMs = 8000;
        final int waitMs = timeoutMs;

        new Thread(() -> {
            DatagramSocket socket = null;
            try {
                socket = new DatagramSocket();
                socket.setBroadcast(true);
                socket.setSoTimeout(220);
                byte[] probe = PROBE.getBytes(StandardCharsets.UTF_8);
                sendProbe(socket, probe, true);
                long started = System.currentTimeMillis();
                long lastProbe = started;
                Map<String, JSObject> found = new LinkedHashMap<>();
                while (System.currentTimeMillis() - started < waitMs) {
                    // 广播可能被 Wi-Fi 省电丢弃；隔一小段时间再补发一次
                    if (System.currentTimeMillis() - lastProbe > 650) {
                        sendProbe(socket, probe, false);
                        lastProbe = System.currentTimeMillis();
                    }
                    DatagramPacket packet = new DatagramPacket(new byte[8192], 8192);
                    try {
                        socket.receive(packet);
                    } catch (SocketTimeoutException timeout) {
                        continue;
                    }
                    String text = new String(packet.getData(), packet.getOffset(), packet.getLength(), StandardCharsets.UTF_8);
                    JSONObject msg;
                    try {
                        msg = new JSONObject(text);
                    } catch (Exception ignored) {
                        continue;
                    }
                    if (!"collab.host".equals(msg.optString("kagami"))) continue;
                    String id = msg.optString("id", "");
                    int port = msg.optInt("port", 0);
                    InetAddress address = packet.getAddress();
                    if (id.isEmpty() || port <= 0 || port > 65535 || address == null) continue;
                    String url = "http://" + address.getHostAddress() + ":" + port;
                    if (found.containsKey(url)) continue;
                    JSObject host = new JSObject();
                    host.put("id", id);
                    host.put("name", msg.optString("name", "Kagami 主机"));
                    host.put("url", url);
                    found.put(url, host);
                }
                JSArray hosts = new JSArray();
                for (JSObject host : found.values()) hosts.put(host);
                JSObject result = new JSObject();
                result.put("hosts", hosts);
                call.resolve(result);
            } catch (Exception e) {
                Log.w(TAG, "discover failed", e);
                call.reject("搜索附近主机失败：" + (e.getMessage() == null ? e.toString() : e.getMessage()));
            } finally {
                if (socket != null) socket.close();
            }
        }, "kagami-lan-discovery").start();
    }

    private static void sendProbe(DatagramSocket socket, byte[] probe, boolean first) {
        try {
            socket.send(new DatagramPacket(probe, probe.length, InetAddress.getByName("255.255.255.255"), DISCOVERY_PORT));
        } catch (Exception e) {
            Log.d(TAG, "limited broadcast failed: " + e.getMessage());
        }
        // 每个网卡的子网广播地址（Windows 移动热点、多网卡时默认广播不一定走对接口）
        try {
            for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InterfaceAddress iface : nif.getInterfaceAddresses()) {
                    InetAddress broadcast = iface.getBroadcast();
                    if (broadcast == null || !(broadcast instanceof Inet4Address)) continue;
                    try {
                        socket.send(new DatagramPacket(probe, probe.length, broadcast, DISCOVERY_PORT));
                    } catch (Exception ignored) {
                    }
                }
            }
        } catch (Exception e) {
            Log.d(TAG, "interface broadcast enumerate failed: " + (first ? "" : "") + e.getMessage());
        }
    }
}
