//go:build darwin && cgo

#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

// Only project Cue gets a dedicated start/stop message handler for the system's
// single-window picker. No arbitrary native commands or file paths.
id LBInstallPreview(WKWebView *view, NSString *root, NSInteger windowNumber);
void LBReleasePreview(id preview);
void LBStopPreview(id preview);
@interface LBController : NSObject <NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate>
@property(retain) NSWindow *window;
@property(copy) NSString *root;
@property(assign) id preview;
@property(assign) BOOL projectCue;
@end

@implementation LBController

- (void)webView:(WKWebView *)view requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)origin
    initiatedByFrame:(WKFrameInfo *)frame type:(WKMediaCaptureType)type
    decisionHandler:(void (^)(WKPermissionDecision))reply API_AVAILABLE(macos(12.0)) {
    NSURL *root = [NSURL URLWithString:self.root];
    BOOL local = frame.isMainFrame && [origin.protocol isEqualToString:root.scheme] &&
        [origin.host isEqualToString:root.host] && origin.port == root.port.integerValue;
    reply(local && type == WKMediaCaptureTypeMicrophone ? WKPermissionDecisionPrompt : WKPermissionDecisionDeny);
}

- (void)windowWillClose:(NSNotification *)note {
    [NSApp stop:nil];
}
- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)visible {
    [self.window makeKeyAndOrderFront:nil];
    return YES;
}

- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))reply {
    NSString *target = action.request.URL.absoluteString;
    if (action.targetFrame.isMainFrame && ([target isEqualToString:self.root] ||
        [target hasPrefix:[self.root stringByAppendingString:@"#"]])) {
        reply(WKNavigationActionPolicyAllow);
        return;
    }
    if (@available(macOS 11.3, *)) {
        if (action.shouldPerformDownload &&
            [target hasPrefix:[@"blob:" stringByAppendingString:self.root]]) {
            reply(WKNavigationActionPolicyDownload);
            return;
        }
    }
    if (action.navigationType == WKNavigationTypeLinkActivated &&
        ([target isEqualToString:@"https://claude.ai/settings/usage"] ||
         [target isEqualToString:@"https://chatgpt.com/codex/settings/usage"] ||
         [target isEqualToString:@"https://github.com/bytexv/L-Bridge/releases"] ||
         [target isEqualToString:@"https://code.claude.com/docs/en/setup"] ||
         [target isEqualToString:@"https://developers.openai.com/codex/cli"] ||
         [target isEqualToString:@"https://developers.openai.com/codex/mcp/"] ||
         [target isEqualToString:@"https://developers.openai.com/codex/app/"] ||
         [target isEqualToString:@"https://claude.com/download"] ||
         [target isEqualToString:@"https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop"])) {
        [[NSWorkspace sharedWorkspace] openURL:action.request.URL];
    }
    reply(WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView *)view navigationAction:(WKNavigationAction *)action
    didBecomeDownload:(WKDownload *)download API_AVAILABLE(macos(11.3)) {
    download.delegate = self;
}
- (void)download:(WKDownload *)download decideDestinationUsingResponse:(NSURLResponse *)response
    suggestedFilename:(NSString *)file completionHandler:(void (^)(NSURL *))reply API_AVAILABLE(macos(11.3)) {
    NSSavePanel *panel = [NSSavePanel savePanel];
    panel.nameFieldStringValue = file.lastPathComponent;
    panel.message = @"Choose a new file for this goal export.";
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result){
        NSURL *dest = panel.URL;
        if (result != NSModalResponseOK || !dest.isFileURL) { reply(nil); return; }
        if ([[NSFileManager defaultManager] fileExistsAtPath:dest.path]) {
            reply(nil);
            NSAlert *notice = [[[NSAlert alloc] init] autorelease];
            notice.messageText = @"Your existing file was kept";
            notice.informativeText = @"Export again with a new file name.";
            [notice beginSheetModalForWindow:self.window completionHandler:nil];
            return;
        }
        reply(dest);
    }];
}
- (void)download:(WKDownload *)download didFailWithError:(NSError *)error resumeData:(NSData *)data API_AVAILABLE(macos(11.3)) {
    if (error.code == NSURLErrorCancelled) return;
    NSAlert *notice = [[[NSAlert alloc] init] autorelease];
    notice.messageText = @"The export could not be saved";
    notice.informativeText = @"Choose a new file in a writable folder and try again.";
    [notice beginSheetModalForWindow:self.window completionHandler:nil];
}
- (void)webView:(WKWebView *)view runJavaScriptConfirmPanelWithMessage:(NSString *)message
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))reply {
    if (!frame.isMainFrame) { reply(NO); return; }
    NSAlert *alert = [[[NSAlert alloc] init] autorelease];
    alert.messageText = @"Review in L-Bridge";
    alert.informativeText = message;
    [alert addButtonWithTitle:@"Cancel"];
    [alert addButtonWithTitle:@"Continue"];
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result){
        reply(result == NSAlertSecondButtonReturn);
    }];
}
- (void)webView:(WKWebView *)view runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))reply {
    if (!frame.isMainFrame) {reply(nil); return;}
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.canChooseDirectories = NO;
    panel.canChooseFiles = YES;
    panel.allowsMultipleSelection = NO;
    panel.message = self.projectCue ? @"Choose a screenshot to review and crop." : @"Choose a file to review in L-Bridge.";
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result){
        reply(result == NSModalResponseOK ? panel.URLs : nil);
    }];
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {
    LBStopPreview(self.preview);
    [view reload];
}
- (void)webView:(WKWebView *)view didFailProvisionalNavigation:(WKNavigation *)nav withError:(NSError *)error {
    if (error.code == NSURLErrorCancelled || error.code == 102) return;
    NSAlert *notice = [[[NSAlert alloc] init] autorelease];
    notice.messageText = @"The local service is unavailable";
    notice.informativeText = @"Retry the connection or close this window and reopen L-Bridge.";
    [notice addButtonWithTitle:@"Retry"];
    [notice addButtonWithTitle:@"Close"];
    [notice beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result){
        if (result == NSAlertFirstButtonReturn)
            [view loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:self.root]]];
        else [self.window close];
    }];
}
@end

static NSMenu *LBMenu(NSMenu *bar, NSString *title) {
    NSMenuItem *item = [bar addItemWithTitle:title action:nil keyEquivalent:@""];
    NSMenu *menu = [[[NSMenu alloc] initWithTitle:title] autorelease];
    item.submenu = menu;
    return menu;
}
static void LBMakeMenus(void) {
    NSMenu *bar = [[[NSMenu alloc] init] autorelease];
    NSMenu *app = LBMenu(bar, @"L-Bridge");
    [app addItemWithTitle:@"About L-Bridge" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
    [app addItem:[NSMenuItem separatorItem]];
    [app addItemWithTitle:@"Hide L-Bridge" action:@selector(hide:) keyEquivalent:@"h"];
    [app addItemWithTitle:@"Quit L-Bridge Window" action:@selector(terminate:) keyEquivalent:@"q"];
    NSMenu *edit = LBMenu(bar, @"Edit");
    [edit addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
    [edit addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
    [edit addItem:[NSMenuItem separatorItem]];
    [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    NSMenu *window = LBMenu(bar, @"Window");
    [window addItemWithTitle:@"Minimize" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    [window addItemWithTitle:@"Zoom" action:@selector(performZoom:) keyEquivalent:@""];
    [window addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
    NSApp.windowsMenu = window;
    NSApp.mainMenu = bar;
}

void LBOpen(const char *url, const char *script, int floating, int projectCue) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        LBController *host = [[[LBController alloc] init] autorelease];
        host.root = [NSString stringWithUTF8String:url];
        host.projectCue = projectCue != 0;
        NSApp.delegate = host;
        LBMakeMenus();
        NSRect area = [NSScreen mainScreen].visibleFrame;
        NSRect initial = NSMakeRect(0,0,MIN(1240,area.size.width*0.92),MIN(824,area.size.height*0.91));
        if (floating) initial = NSMakeRect(0,0,MIN(468,area.size.width*0.90),MIN(728,area.size.height*0.91));
        NSWindow *window = [[[NSWindow alloc] initWithContentRect:initial
            styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
            backing:NSBackingStoreBuffered defer:NO] autorelease];
        window.releasedWhenClosed = NO;
        window.delegate = host;
        window.title = @"L-Bridge";
        window.contentMinSize = NSMakeSize(580,420);
        host.window = window;
        if (floating) {
            window.title = @"Cue · Speak to Change";
            window.contentMinSize = NSMakeSize(340,400);
            window.level = NSFloatingWindowLevel;
            window.collectionBehavior = NSWindowCollectionBehaviorMoveToActiveSpace | NSWindowCollectionBehaviorFullScreenAuxiliary;
            [window setFrameTopLeftPoint:NSMakePoint(NSMaxX(area)-initial.size.width-20,NSMaxY(area)-18)];
            [window setFrameAutosaveName:@"L-Bridge SPC"];
        } else {
            [window center];
            [window setFrameAutosaveName:@"L-Bridge Workspace"];
        }

        WKWebViewConfiguration *config = [[[WKWebViewConfiguration alloc] init] autorelease];
        config.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
        WKUserScript *bootstrap = [[[WKUserScript alloc]
            initWithSource:[NSString stringWithUTF8String:script]
            injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES] autorelease];
        [config.userContentController addUserScript:bootstrap];
        WKWebView *view = [[[WKWebView alloc] initWithFrame:initial configuration:config] autorelease];
        view.navigationDelegate = host;
        view.UIDelegate = host;
        view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        window.contentView = view;
        if (host.projectCue) host.preview = LBInstallPreview(view, host.root, window.windowNumber);
        [view loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:host.root]]];
        [window makeKeyAndOrderFront:nil];
        [window makeFirstResponder:view];
        [NSApp activateIgnoringOtherApps:YES];
        [NSApp run];
        LBReleasePreview(host.preview);
        host.preview = nil;
        view.navigationDelegate = nil;
        view.UIDelegate = nil;
        NSApp.delegate = nil;
    }
}
void LBClose(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [NSApp stop:nil];
        [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined location:NSZeroPoint
            modifierFlags:0 timestamp:0 windowNumber:0 context:nil subtype:0 data1:0 data2:0] atStart:YES];
    });
}
