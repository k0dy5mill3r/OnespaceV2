import Capacitor
import EventKit
import Foundation
import UIKit
import UniformTypeIdentifiers

/// Passes calls from src/platform/capacitor.ts on to Folders, Cloud, Calendars and Pencil. Handwriting recognition and Google's own sign-in are Android only.
@objc(OnespaceDevicePlugin)
public class OnespaceDevicePlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "OnespaceDevicePlugin"
    public let jsName = "OnespaceDevice"
    public let pluginMethods: [CAPPluginMethod] = [
        "pickFolder", "listFolder", "releaseFolder", "copyIn", "copyOut", "removeFile", "signIn", "cancelSignIn", "cloudRequest",
        "checkPermissions", "requestPermissions", "calendars", "events", "addEvent", "removeEvent", "openEvent", "setPen"
    ].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    private let background = DispatchQueue(label: "app.onespace.device", qos: .utility)
    private let folders = Folders()
    private let cloud = Cloud()
    private let calendarStore = Calendars()
    private let pencil = Pencil()
    private var picking: CAPPluginCall?

    override public func load() {
        pencil.onAction = { [weak self] in self?.notifyListeners("penAction", data: ["action": $0]) }
        DispatchQueue.main.async {
            if let webView = self.webView { self.pencil.attach(to: webView) }
        }
    }

    /// While `on`, the Pencil draws on the open note instead of typing with Scribble.
    @objc func setPen(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.pencil.writes = call.getBool("on", false)
            call.resolve()
        }
    }

    private func run(_ call: CAPPluginCall, _ work: @escaping () throws -> [String: Any]) {
        background.async {
            do {
                call.resolve(try work())
            } catch {
                call.reject(error.localizedDescription, nil, error)
            }
        }
    }

    // MARK: Folders

    @objc func pickFolder(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.picking = call
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
            picker.delegate = self
            self.bridge?.viewController?.present(picker, animated: true)
        }
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = picking else { return }
        picking = nil
        guard let url = urls.first else { return call.resolve() }
        run(call) { try self.folders.keep(url) }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        picking?.resolve()
        picking = nil
    }

    @objc func listFolder(_ call: CAPPluginCall) {
        run(call) { try self.folders.list(call.getString("folder", ""), call.getString("dir", "")) }
    }

    @objc func releaseFolder(_ call: CAPPluginCall) {
        run(call) { self.folders.release(call.getString("folder", "")) }
    }

    @objc func copyIn(_ call: CAPPluginCall) {
        run(call) { try self.folders.copyIn(call.getString("folder", ""), call.getString("path", ""), call.getString("to", "")) }
    }

    @objc func copyOut(_ call: CAPPluginCall) {
        run(call) { try self.folders.copyOut(call.getString("from", ""), call.getString("folder", ""), call.getString("path", "")) }
    }

    @objc func removeFile(_ call: CAPPluginCall) {
        run(call) { try self.folders.remove(call.getString("folder", ""), call.getString("path", "")) }
    }

    // MARK: Cloud storage

    private func finish(_ call: CAPPluginCall, _ result: Result<[String: Any], Error>) {
        switch result {
        case .success(let reply): call.resolve(reply)
        case .failure(let error): call.reject(error.localizedDescription, nil, error)
        }
    }

    @objc func signIn(_ call: CAPPluginCall) {
        guard let url = URL(string: call.getString("url", "")) else { return call.reject("Bad address.") }
        DispatchQueue.main.async {
            self.cloud.signIn(url, scheme: call.getString("scheme", ""), over: self.bridge?.viewController?.view.window) { result in
                self.finish(call, result.map { back in back.map { ["url": $0.absoluteString] } ?? [:] })
            }
        }
    }

    @objc func cancelSignIn(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.cloud.cancelSignIn()
            call.resolve()
        }
    }

    @objc func cloudRequest(_ call: CAPPluginCall) {
        let headers = (call.getObject("headers") ?? [:]).compactMapValues { $0 as? String }
        cloud.request(
            method: call.getString("method", "GET"), url: call.getString("url", ""), headers: headers, text: call.getString("text"), file: call.getString("file"), to: call.getString("to")
        ) { self.finish(call, $0) }
    }

    // MARK: Calendars

    @objc override public func checkPermissions(_ call: CAPPluginCall) {
        call.resolve(["calendar": Calendars.permission()])
    }

    @objc override public func requestPermissions(_ call: CAPPluginCall) {
        calendarStore.ask { call.resolve(["calendar": Calendars.permission()]) }
    }

    @objc func calendars(_ call: CAPPluginCall) {
        run(call) { ["calendars": self.calendarStore.list()] }
    }

    @objc func events(_ call: CAPPluginCall) {
        run(call) { ["events": self.calendarStore.events(from: call.getDouble("from", 0), to: call.getDouble("to", 0))] }
    }

    @objc func addEvent(_ call: CAPPluginCall) {
        run(call) {
            try self.calendarStore.add(
                calendar: call.getString("calendarId", ""), title: call.getString("title", ""), begin: call.getDouble("begin", 0), end: call.getDouble("end", 0),
                allDay: call.getBool("allDay", false), location: call.getString("location", ""), notes: call.getString("description", ""))
            return [:]
        }
    }

    @objc func removeEvent(_ call: CAPPluginCall) {
        run(call) {
            try self.calendarStore.remove(call.getString("id", ""), at: call.getDouble("begin", 0))
            return [:]
        }
    }

    /// iOS can't open one event in Calendar, only the day it's on.
    @objc func openEvent(_ call: CAPPluginCall) {
        let date = Date(timeIntervalSince1970: call.getDouble("begin", 0) / 1000)
        guard let url = URL(string: "calshow:\(Int(date.timeIntervalSinceReferenceDate))") else { return call.resolve() }
        DispatchQueue.main.async {
            UIApplication.shared.open(url) { _ in call.resolve() }
        }
    }
}
