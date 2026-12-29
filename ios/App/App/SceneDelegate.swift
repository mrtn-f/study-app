import UIKit
import Capacitor
import WebKit

/// UIScene lifecycle (required by the iOS 27 SDK). The window and its root (Main.storyboard → CAPBridgeViewController)
/// come from UISceneStoryboardFile in Info.plist; URL opens and universal links are forwarded to Capacitor like before.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard scene is UIWindowScene else { return }
        // Apple Pencil double-tap / squeeze → the web app (src/lib/pencil.ts); the root view exists once the
        // storyboard window is up, so wait a turn of the run loop
        DispatchQueue.main.async { [weak self] in self?.attachPencil() }
        // a launch through a URL / universal link
        if let url = connectionOptions.urlContexts.first?.url {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: [:])
        }
        if let activity = connectionOptions.userActivities.first {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: activity, restorationHandler: { _ in })
        }
    }

    private let pencil = PencilBridge()
    private let appIcon = AppIconBridge()
    private let widget = WidgetBridge()

    private func attachPencil() {
        guard let vc = window?.rootViewController as? CAPBridgeViewController, let view = vc.view else { return }
        pencil.bridge = vc
        let interaction = UIPencilInteraction()
        interaction.delegate = pencil
        view.addInteraction(interaction)
        // Settings → App logo → the home screen icon (src/native/appIcon.ts)
        if let content = vc.webView?.configuration.userContentController {
            content.removeScriptMessageHandler(forName: AppIconBridge.name)
            content.add(appIcon, name: AppIconBridge.name)
            // cards due → the widget and the daily reminder (src/native/widget.tsx)
            widget.webView = vc.webView
            content.removeScriptMessageHandler(forName: WidgetBridge.name)
            content.add(widget, name: WidgetBridge.name)
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: context.url, options: [:])
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
    }
}

/// Sends Apple Pencil double-taps (and Pencil Pro squeezes) to the web view as a `mystudy:pencil` event, with the
/// action the user chose in the iPad's Settings → Apple Pencil, so the notebook can switch to the eraser and back.
final class PencilBridge: NSObject, UIPencilInteractionDelegate {
    weak var bridge: CAPBridgeViewController?

    private func send(_ kind: String, _ action: String) {
        let js = "window.dispatchEvent(new CustomEvent('mystudy:pencil',{detail:{kind:'\(kind)',action:'\(action)'}}))"
        bridge?.webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    private static func name(_ a: UIPencilPreferredAction) -> String {
        switch a {
        case .ignore: return "ignore"
        case .switchEraser: return "switchEraser"
        case .switchPrevious: return "switchPrevious"
        case .showColorPalette: return "showColorPalette"
        default:
            if #available(iOS 16.0, *), a == .showInkAttributes { return "showInkAttributes" }
            if #available(iOS 17.5, *), a == .showContextualPalette { return "showContextualPalette" }
            return "switchEraser"
        }
    }

    // iOS 12.1 – 17.4
    func pencilInteractionDidTap(_ interaction: UIPencilInteraction) {
        send("tap", PencilBridge.name(UIPencilInteraction.preferredTapAction))
    }

    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
        send("tap", PencilBridge.name(UIPencilInteraction.preferredTapAction))
    }

    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
        guard squeeze.phase == .ended else { return }
        send("squeeze", PencilBridge.name(UIPencilInteraction.preferredSqueezeAction))
    }
}

/// Switches the home screen icon to the logo picked in Settings → App logo. The web app posts the alternate icon's
/// name (`AppIcon-<id>`, "" = the main icon) to `window.webkit.messageHandlers.mystudyAppIcon`; the icons are app icon
/// sets in Assets.xcassets (ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS), made by scripts/app-icons.mjs.
final class AppIconBridge: NSObject, WKScriptMessageHandler {
    static let name = "mystudyAppIcon"

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? String else { return }
        let wanted: String? = body.isEmpty ? nil : body
        let app = UIApplication.shared
        // iOS shows a note on every switch, so only switch when the icon really changes
        guard app.supportsAlternateIcons, app.alternateIconName != wanted else { return }
        app.setAlternateIconName(wanted) { error in
            if let error = error { NSLog("MyStudy: could not switch the app icon: \(error.localizedDescription)") }
        }
    }
}
