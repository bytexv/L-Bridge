//go:build darwin && cgo

#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <CoreImage/CoreImage.h>

// macOS 14+ owns the picker. No window enumeration or whole-desktop fallback.
// Only the floating view gets this handler. Frames stay within that process.
API_AVAILABLE(macos(14.0))
@interface LBPreview : NSObject <WKScriptMessageHandler, SCContentSharingPickerObserver, SCStreamDelegate, SCStreamOutput> {
    dispatch_queue_t _frames;
    CIContext *_context;
    BOOL _pending;
}
@property(assign) WKWebView *view;
@property(copy) NSString *root;
@property(assign) NSInteger windowNumber;
@property(retain) SCStream *stream;
@property(assign) BOOL picking;
- (void)stop;
@end

@implementation LBPreview
- (instancetype)init {
    if ((self = [super init])) {
        _frames = dispatch_queue_create("org.lbridge.spc.frames", DISPATCH_QUEUE_SERIAL);
        _context = [[CIContext contextWithOptions:@{kCIContextCacheIntermediates:@NO}] retain];
    }
    return self;
}

- (void)dealloc {
    [_context release];
    [_root release];
    [_stream release];
    dispatch_release(_frames);
    [super dealloc];
}

- (void)stop {
    if (!self.picking && !self.stream) return;
    self.picking = NO;
    SCContentSharingPicker *picker = SCContentSharingPicker.sharedPicker;
    [picker removeObserver:self];
    picker.active = NO;
    SCStream *stream = [[self.stream retain] autorelease];
    self.stream = nil;
    if (stream) {
        [stream removeStreamOutput:self type:SCStreamOutputTypeScreen error:NULL];
        [stream stopCaptureWithCompletionHandler:nil];
    }
}

- (void)ended {
    if (!self.picking && !self.stream) return;
    [self stop];
    if (![self.view.URL.absoluteString isEqualToString:self.root]) return;
    [self.view callAsyncJavaScript:@"steering.frame(null)" arguments:@{} inFrame:nil
        inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (!message.frameInfo.isMainFrame || message.webView != self.view ||
        ![message.frameInfo.request.URL.absoluteString isEqualToString:self.root] ||
        ![self.view.URL.absoluteString isEqualToString:self.root] ||
        ![message.body isKindOfClass:NSString.class]) return;
    if ([message.body isEqual:@"stop"]) { [self stop]; return; }
    if (![message.body isEqual:@"start"] || self.picking || self.stream || !self.view.window.visible) return;
    SCContentSharingPickerConfiguration *config = [[[SCContentSharingPickerConfiguration alloc] init] autorelease];
    config.allowedPickerModes = SCContentSharingPickerModeSingleWindow;
    config.excludedWindowIDs = @[@(self.windowNumber)];
    config.allowsChangingSelectedContent = NO;
    SCContentSharingPicker *picker = SCContentSharingPicker.sharedPicker;
    self.picking = YES;
    picker.defaultConfiguration = config;
    picker.maximumStreamCount = @1;
    [picker addObserver:self];
    picker.active = YES;
    [picker presentPickerUsingContentStyle:SCShareableContentStyleWindow];
}

- (void)contentSharingPicker:(SCContentSharingPicker *)picker didCancelForStream:(SCStream *)stream {
    dispatch_async(dispatch_get_main_queue(), ^{ if (self.picking) [self ended]; });
}

- (void)contentSharingPickerStartDidFailWithError:(NSError *)error {
    dispatch_async(dispatch_get_main_queue(), ^{ if (self.picking) [self ended]; });
}

- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
    dispatch_async(dispatch_get_main_queue(), ^{ if (stream == self.stream) [self ended]; });
}

- (void)contentSharingPicker:(SCContentSharingPicker *)picker didUpdateWithFilter:(SCContentFilter *)filter forStream:(SCStream *)existing {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!self.picking || self.stream || existing) return;
        CGRect rect = filter.contentRect;
        if (filter.style != SCShareableContentStyleWindow || CGRectIsEmpty(rect) ||
            ![self.view.URL.absoluteString isEqualToString:self.root]) { [self ended]; return; }
        CGFloat scale = MIN(1.5, MIN(1440.0 / CGRectGetWidth(rect), 1080.0 / CGRectGetHeight(rect)));
        SCStreamConfiguration *config = [[[SCStreamConfiguration alloc] init] autorelease];
        config.width = MAX(2, floor(CGRectGetWidth(rect)*scale/2)*2);
        config.height = MAX(2, floor(CGRectGetHeight(rect)*scale/2)*2);
        config.showsCursor = NO;
        config.capturesAudio = NO;
        config.minimumFrameInterval = CMTimeMake(1,6);
        config.queueDepth = 3;
        config.pixelFormat = kCVPixelFormatType_32BGRA;
        SCStream *stream = [[[SCStream alloc] initWithFilter:filter configuration:config delegate:self] autorelease];
        self.stream = stream;
        if (![stream addStreamOutput:self type:SCStreamOutputTypeScreen sampleHandlerQueue:self->_frames error:NULL]){
            [self ended]; return;
        }
        self.picking = NO;
        [stream startCaptureWithCompletionHandler:^(NSError *error) {
            if (error) dispatch_async(dispatch_get_main_queue(), ^{ if (stream == self.stream) [self ended]; });
        }];
    });
}

- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
    @autoreleasepool {
        if (type != SCStreamOutputTypeScreen || !CMSampleBufferIsValid(sample)) return;
        CVImageBufferRef buffer = CMSampleBufferGetImageBuffer(sample);
        if (!buffer) return;
        NSArray *attachments = (NSArray *)CMSampleBufferGetSampleAttachmentsArray(sample,false);
        NSNumber *status = [attachments.firstObject objectForKey:SCStreamFrameInfoStatus];
        if (!status || status.integerValue != SCFrameStatusComplete) return;
        // Hold at most one frame while WebKit is busy. No recording or files.
        @synchronized(self) {
            if (_pending) return;
            _pending = YES;
        }
        CIImage *image = [CIImage imageWithCVImageBuffer:buffer];
        CGColorSpaceRef colors = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        NSData *jpeg = [_context JPEGRepresentationOfImage:image colorSpace:colors options:@{}];
        CGColorSpaceRelease(colors);
        NSString *frame = [jpeg base64EncodedStringWithOptions:0];
        dispatch_async(dispatch_get_main_queue(), ^{
            if (!frame || self.stream != stream || ![self.view.URL.absoluteString isEqualToString:self.root]) {
                @synchronized(self) { self->_pending = NO; }
                if (self.stream == stream) [self ended];
                return;
            }
            [self.view callAsyncJavaScript:@"steering.frame(frame)" arguments:@{@"frame":frame}
                inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:^(id result, NSError *error) {
                    @synchronized(self) { self->_pending = NO; }
                    if (error && self.stream == stream) [self ended];
                }];
        });
    }
}
@end

id LBInstallPreview(WKWebView *view, NSString *root, NSInteger windowNumber) {
    if (@available(macOS 14.0,*)) {
        LBPreview *preview = [[LBPreview alloc] init];
        preview.view = view;
        preview.root = root;
        preview.windowNumber = windowNumber;
        [view.configuration.userContentController addScriptMessageHandler:preview name:@"spcPreview"];
        return preview;
    }
    return nil;
}
void LBStopPreview(id preview) {
    if (@available(macOS 14.0,*)) [(LBPreview *)preview stop];
}
void LBReleasePreview(id preview) {
    if (@available(macOS 14.0,*)) {
        LBPreview *owner = preview;
        [owner stop];
        [owner.view.configuration.userContentController removeScriptMessageHandlerForName:@"spcPreview"];
        owner.view = nil;
        [owner release];
    }
}
