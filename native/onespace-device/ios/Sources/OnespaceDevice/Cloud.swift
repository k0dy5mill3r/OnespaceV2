import AuthenticationServices
import Foundation
import UIKit

/// Signing in to Google Drive and OneDrive, and HTTPS to them. Files go straight to and from storage. capacitor.ts checks the address.
final class Cloud: NSObject, ASWebAuthenticationPresentationContextProviding, URLSessionTaskDelegate {
    private struct Problem: LocalizedError {
        let errorDescription: String?
        init(_ text: String) { errorDescription = text }
    }

    private var signingIn: ASWebAuthenticationSession?
    private weak var window: UIWindow?
    private lazy var session: URLSession = {
        let settings = URLSessionConfiguration.ephemeral
        settings.timeoutIntervalForRequest = 60
        return URLSession(configuration: settings, delegate: self, delegateQueue: nil)
    }()

    // MARK: Signing in (on the main thread)

    /// Gives the address the browser was sent back to, or nothing if it was cancelled.
    func signIn(_ url: URL, scheme: String, over window: UIWindow?, _ done: @escaping (Result<URL?, Error>) -> Void) {
        signingIn?.cancel()
        self.window = window
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { back, error in
            if let error = error, (error as? ASWebAuthenticationSessionError)?.code != .canceledLogin { return done(.failure(error)) }
            done(.success(back))
        }
        session.presentationContextProvider = self
        signingIn = session
        if !session.start() { done(.failure(Problem("The sign-in page can't be opened."))) }
    }

    func cancelSignIn() {
        signingIn?.cancel()
        signingIn = nil
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        window ?? ASPresentationAnchor()
    }

    // MARK: Requests

    func request(method: String, url: String, headers: [String: String], text: String?, file: String?, to: String?, _ done: @escaping (Result<[String: Any], Error>) -> Void) {
        guard let address = URL(string: url), address.scheme == "https" else { return done(.failure(Problem("Only secure addresses are allowed."))) }
        var request = URLRequest(url: address)
        request.httpMethod = method
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }

        func reply(_ response: URLResponse?, _ body: String) {
            guard let http = response as? HTTPURLResponse else { return done(.failure(Problem("The cloud didn't answer."))) }
            done(.success(["status": http.statusCode, "location": http.value(forHTTPHeaderField: "Location") ?? "", "text": body]))
        }
        func finished(_ data: Data?, _ response: URLResponse?, _ error: Error?) {
            if let error = error { return done(.failure(error)) }
            reply(response, String(decoding: data ?? Data(), as: UTF8.self))
        }

        if let to = to, let target = URL(string: to) {
            session.downloadTask(with: request) { temporary, response, error in
                guard let temporary = temporary, error == nil else { return done(.failure(error ?? Problem("The cloud didn't answer."))) }
                do {
                    // The temporary file is gone once this returns.
                    if let status = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(status) {
                        try? FileManager.default.removeItem(at: target)
                        try FileManager.default.moveItem(at: temporary, to: target)
                        reply(response, "")
                    } else {
                        reply(response, String(decoding: try Data(contentsOf: temporary), as: UTF8.self))
                    }
                } catch {
                    done(.failure(error))
                }
            }.resume()
        } else if let file = file, let source = URL(string: file) {
            session.uploadTask(with: request, fromFile: source, completionHandler: finished).resume()
        } else {
            request.httpBody = text?.data(using: .utf8)
            session.dataTask(with: request, completionHandler: finished).resume()
        }
    }

    /// OneDrive sends downloads to another server, which must not get the token.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard task.originalRequest?.httpMethod == "GET", let url = request.url, url.scheme == "https" else { return completionHandler(nil) }
        completionHandler(URLRequest(url: url))
    }
}
