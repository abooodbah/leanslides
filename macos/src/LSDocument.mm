#import "LSDocument.h"

#import "LSAppDelegate.h"
#import "LSDocumentWindowController.h"
#import "LSText.h"
#import "LSTiming.h"

#include "core/SlideCore.h"

#include <chrono>
#include <ctime>
#include <filesystem>
#include <memory>
#include <string>

NSString *const LSDocumentTypeName = @"LeanSlides Presentation";

namespace {

NSArray *OrEmpty(NSArray *value) {
    return value != nil ? value : @[];
}

NSString *OrBlank(NSString *value) {
    return value != nil ? value : @"";
}

NSString *const LSDocumentErrorDomain = @"io.github.abooodbah.LeanSlides.document";
NSString *const LSRecentKey = @"LeanSlidesRecent";
NSString *const LSPlacesKey = @"LeanSlidesPlaces";
constexpr NSUInteger kMaximumRecent = 10;
// How long a slide stays on screen before its place is written.
constexpr double kSavePlacesDelay = 0.4;

NSError *DocumentError(NSInteger code, NSString *description) {
    return [NSError errorWithDomain:LSDocumentErrorDomain
                               code:code
                           userInfo:@{NSLocalizedDescriptionKey : description}];
}

unsigned NextTabId(void) {
    static unsigned next = 0;
    return ++next;
}

void AddRecent(NSString *path) {
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    NSMutableArray<NSString *> *recent = [NSMutableArray array];
    for (id item in OrEmpty([defaults arrayForKey:LSRecentKey])) {
        if ([item isKindOfClass:NSString.class] && ![item isEqualToString:path]) {
            [recent addObject:item];
        }
    }
    [recent insertObject:path atIndex:0];
    while (recent.count > kMaximumRecent) {
        [recent removeLastObject];
    }
    [defaults setObject:recent forKey:LSRecentKey];
}

void AppendJson(std::string &json, NSString *value) {
    const char *utf8 = value.UTF8String;
    leanslides::core::AppendJsonString(json, utf8 != nullptr ? utf8 : "");
}

BOOL SmokeTesting(void) {
    id delegate = NSApp.delegate;
    return [delegate isKindOfClass:LSAppDelegate.class] && [delegate smokeTesting];
}

// Every window's places, read from the settings the first time one is needed.
leanslides::core::PlaceStore &Places(void) {
    static leanslides::core::PlaceStore store;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      // stringForKey: turns a number into text; anything else that is not
      // text gives nil.
      const char *text = [NSUserDefaults.standardUserDefaults stringForKey:LSPlacesKey].UTF8String;
      if (text != nullptr) {
          store.Load(text);
      }
    });
    return store;
}

BOOL placesChanged = NO;

}  // namespace

@interface LSDocument () {
    NSURL *_sourceURL;
    std::shared_ptr<leanslides::core::Presentation> _deck;
    leanslides::core::PlaceKeys _placeKeys;
    std::string _failureJson;
    unsigned _tabId;
    unsigned _generation;
    NSUInteger _lastCoreMilliseconds;
    NSTimer *_pollTimer;
    NSDate *_loadedDate;
    NSNumber *_loadedSize;
    NSDate *_pendingDate;
    NSNumber *_pendingSize;
    NSTimeInterval _pendingSince;
    BOOL _missingReported;
}
@end

@implementation LSDocument

+ (BOOL)autosavesInPlace {
    return NO;
}

+ (NSArray<NSString *> *)readableTypes {
    return @[ LSDocumentTypeName ];
}

+ (NSArray<NSString *> *)writableTypes {
    return @[];
}

+ (BOOL)canConcurrentlyReadDocumentsOfType:(NSString *)typeName {
    (void)typeName;
    return NO;
}

- (instancetype)init {
    self = [super init];
    if (self != nil) {
        _tabId = NextTabId();
    }
    return self;
}

+ (NSArray<NSString *> *)recentPaths {
    NSMutableArray<NSString *> *recent = [NSMutableArray array];
    for (id item in OrEmpty([NSUserDefaults.standardUserDefaults arrayForKey:LSRecentKey])) {
        if ([item isKindOfClass:NSString.class] && recent.count < kMaximumRecent) {
            [recent addObject:item];
        }
    }
    return recent;
}

+ (void)clearRecent {
    [NSUserDefaults.standardUserDefaults removeObjectForKey:LSRecentKey];
}

- (void)rememberSlide:(unsigned)slide {
    if (_deck == nullptr || SmokeTesting() ||
        !Places().Set(_placeKeys, slide, static_cast<std::uint64_t>(std::time(nullptr)))) {
        return;
    }
    placesChanged = YES;
    [NSObject cancelPreviousPerformRequestsWithTarget:LSDocument.class
                                             selector:@selector(savePlaces)
                                               object:nil];
    [LSDocument.class performSelector:@selector(savePlaces)
                           withObject:nil
                           afterDelay:kSavePlacesDelay
                              inModes:@[ NSRunLoopCommonModes ]];
}

+ (void)savePlaces {
    if (!placesChanged) {
        return;
    }
    placesChanged = NO;
    [NSUserDefaults.standardUserDefaults setObject:@(Places().Serialize().c_str())
                                            forKey:LSPlacesKey];
}

+ (void)clearPlaces {
    placesChanged = NO;
    Places().Clear();
    [NSUserDefaults.standardUserDefaults removeObjectForKey:LSPlacesKey];
}

- (BOOL)hasSourceFile {
    return _sourceURL != nil;
}

- (unsigned)tabId {
    return _tabId;
}

- (unsigned)generation {
    return _generation;
}

- (NSUInteger)lastCoreMilliseconds {
    return _lastCoreMilliseconds;
}

- (BOOL)isRenderable {
    return _deck != nullptr;
}

- (void)makeWindowControllers {
    // The window's tabbing mode (NSWindowTabbingModePreferred) makes a new
    // deck join the front LeanSlides window as a tab.
    LSDocumentWindowController *controller =
        [[LSDocumentWindowController alloc] initWithDocument:self];
    [self addWindowController:controller];
    [self startWatching];
}

- (BOOL)readFromURL:(NSURL *)URL ofType:(NSString *)typeName error:(NSError **)outError {
    (void)typeName;
    if (!URL.isFileURL || !leanslides::core::IsSupportedPresentationPath(
                              std::filesystem::path(URL.fileSystemRepresentation))) {
        if (outError != nullptr) {
            *outError = DocumentError(NSFileReadUnsupportedSchemeError,
                                      LSText(@"unsupported"));
        }
        return NO;
    }
    _sourceURL = URL.URLByStandardizingPath.URLByResolvingSymlinksInPath;
    [self loadFromDisk];
    if (!SmokeTesting()) {
        AddRecent(_sourceURL.path);
    }
    return YES;
}

- (void)loadFromDisk {
    // The stamp is taken before the read, so an edit that lands mid-read
    // shows up as a newer stamp on the next poll.
    NSDate *date = nil;
    NSNumber *size = nil;
    if ([self captureStampDate:&date size:&size]) {
        _loadedDate = date;
        _loadedSize = size;
    }
    if (LSTimingEnabled()) {
        LSTraceTiming(@"document-requested",
                      [NSString stringWithFormat:@"tab=%u generation=%u", _tabId, _generation + 1]);
    }
    const auto coreStart = std::chrono::steady_clock::now();
    leanslides::core::OpenResult result = leanslides::core::OpenPresentationFile(
        std::filesystem::path(_sourceURL.fileSystemRepresentation));
    _lastCoreMilliseconds = static_cast<NSUInteger>(
        std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - coreStart)
            .count());
    const bool renderable = result.ok && leanslides::core::IsRenderableKind(result.kind) &&
                            result.presentation != nullptr;
    _deck = renderable ? result.presentation : nullptr;
    _placeKeys = renderable ? _deck->PlaceKeysFor(OrBlank(_sourceURL.lastPathComponent).UTF8String)
                            : leanslides::core::PlaceKeys{};
    _failureJson = renderable ? std::string() : leanslides::core::FailureJson(result);
    ++_generation;
    _pendingDate = nil;
    _pendingSize = nil;
    _missingReported = NO;
}

- (NSData *)dataOfType:(NSString *)typeName error:(NSError **)outError {
    (void)typeName;
    if (outError != nullptr) {
        *outError = DocumentError(NSFeatureUnsupportedError,
                                  LSText(@"readOnly"));
    }
    return nil;
}

- (BOOL)isDocumentEdited {
    return NO;
}

- (NSString *)readerPayloadJSON {
    std::string json;
    if (_sourceURL == nil) {
        json = "{\"type\":\"empty\",\"recent\":[";
        bool first = true;
        for (NSString *item in [LSDocument recentPaths]) {
            json += first ? "{\"path\":\"" : ",{\"path\":\"";
            first = false;
            AppendJson(json, item);
            json += "\",\"name\":\"";
            AppendJson(json, OrBlank(item.lastPathComponent));
            json += "\"}";
        }
        json += "]}";
        return @(json.c_str());
    }
    json.reserve(_deck != nullptr ? _deck->IndexJson().size() + 1024 : 1024);
    json += _deck != nullptr ? "{\"type\":\"document\",\"tab\":" : "{\"type\":\"fallback\",\"tab\":";
    json += std::to_string(_tabId);
    json += ",\"generation\":";
    json += std::to_string(_generation);
    json += ",\"fileName\":\"";
    AppendJson(json, OrBlank(_sourceURL.lastPathComponent));
    json += "\",\"displayPath\":\"";
    AppendJson(json, OrBlank(_sourceURL.path));
    json += '"';
    if (_deck != nullptr) {
        json += ",\"deckUrl\":\"leanslides://app/deck/";
        json += std::to_string(_tabId) + "/" + std::to_string(_generation) + "/";
        json += "\",\"coreMs\":";
        json += std::to_string(_lastCoreMilliseconds);
        const auto place = SmokeTesting() ? std::nullopt : Places().Get(_placeKeys);
        if (place) {
            json += ",\"place\":";
            json += std::to_string(*place);
        }
        // The smoke test checks that the page can fetch its first slide.
        const std::string first = SmokeTesting() ? std::string() : _deck->FirstSlideJson(place.value_or(0));
        if (!first.empty()) {
            json += ",\"first\":";
            json += first;
        }
        json += ",\"index\":";
        json += _deck->IndexJson();
    } else {
        json += ",\"report\":";
        json += _failureJson;
    }
    json += '}';
    NSString *text = [[NSString alloc] initWithBytes:json.data()
                                              length:json.size()
                                            encoding:NSUTF8StringEncoding];
    return text != nil ? text : @"{\"type\":\"empty\",\"recent\":[]}";
}

- (BOOL)answerDeckRequest:(const leanslides::core::DeckRequest &)request
                     body:(std::string &)body
              contentType:(std::string &)contentType {
    using leanslides::core::DeckResource;
    // The same rule as Windows: only this document's deck, only its current
    // generation. Each window is its own tab on macOS.
    if (!leanslides::core::IsCurrentDeckRequest(request, _deck != nullptr, _tabId, _generation,
                                                _tabId)) {
        return NO;
    }
    // Keeps the deck alive for this request even if a reload replaces it.
    const std::shared_ptr<leanslides::core::Presentation> deck = _deck;
    contentType = "application/json; charset=utf-8";
    const auto start = std::chrono::steady_clock::now();
    switch (request.resource) {
        case DeckResource::Index:
            body = deck->IndexJson();
            return YES;
        case DeckResource::Details:
            body = deck->DetailsJson();
            return YES;
        case DeckResource::Slide: {
            if (request.slide >= deck->SlideCount()) {
                return NO;
            }
            std::string errorCode;
            if (!deck->SlideJson(request.slide, body, errorCode)) {
                // The reader shows this slide as one that could not be read.
                body = "{\"error\":\"";
                leanslides::core::AppendJsonString(body,
                                                   errorCode.empty() ? "read-failed" : errorCode);
                body += "\"}";
            }
            if (LSTimingEnabled()) {
                const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                                    std::chrono::steady_clock::now() - start)
                                    .count();
                LSTraceTiming(@"slide-served",
                              [NSString stringWithFormat:@"tab=%u slide=%lu ms=%lld bytes=%lu",
                                                         request.tab,
                                                         static_cast<unsigned long>(request.slide),
                                                         static_cast<long long>(ms),
                                                         static_cast<unsigned long>(body.size())]);
            }
            return YES;
        }
        case DeckResource::Media:
            if (!deck->Media(request.mediaId, body, contentType) ||
                !leanslides::core::IsServableMediaType(contentType)) {
                body.clear();
                return NO;
            }
            return YES;
    }
    return NO;
}

- (void)reloadFromDisk {
    if (_sourceURL == nil) {
        return;
    }
    [self loadFromDisk];
    for (NSWindowController *controller in self.windowControllers) {
        if ([controller isKindOfClass:LSDocumentWindowController.class]) {
            [(LSDocumentWindowController *)controller documentContentDidChange];
        }
    }
}

- (void)startWatching {
    if (_sourceURL == nil || _pollTimer != nil || SmokeTesting()) {
        return;
    }
    __weak LSDocument *weakSelf = self;
    _pollTimer = [NSTimer timerWithTimeInterval:0.5
                                        repeats:YES
                                          block:^(NSTimer *timer) {
                                            (void)timer;
                                            [weakSelf poll];
                                          }];
    [NSRunLoop.mainRunLoop addTimer:_pollTimer forMode:NSRunLoopCommonModes];
}

- (void)close {
    [_pollTimer invalidate];
    _pollTimer = nil;
    _deck = nullptr;
    [super close];
}

- (BOOL)captureStampDate:(NSDate *__strong *)date size:(NSNumber *__strong *)size {
    if (_sourceURL == nil) {
        return NO;
    }
    NSDictionary<NSURLResourceKey, id> *values =
        [_sourceURL resourceValuesForKeys:@[ NSURLContentModificationDateKey, NSURLFileSizeKey,
                                              NSURLIsRegularFileKey ]
                                    error:nil];
    if (![values[NSURLIsRegularFileKey] boolValue] ||
        values[NSURLContentModificationDateKey] == nil || values[NSURLFileSizeKey] == nil) {
        return NO;
    }
    *date = values[NSURLContentModificationDateKey];
    *size = values[NSURLFileSizeKey];
    return YES;
}

// A changed file is read again once its stamp has held still for 0.35 s.
- (void)poll {
    // The URL cache of resource values would hide a change.
    [_sourceURL removeAllCachedResourceValues];
    NSDate *date = nil;
    NSNumber *size = nil;
    if (![self captureStampDate:&date size:&size]) {
        if (!_missingReported) {
            _missingReported = YES;
            [self broadcastStatus:@"The file was moved or deleted. The last complete view is still shown."
                             tone:@"warning"];
        }
        return;
    }
    _missingReported = NO;
    if ([_loadedDate isEqualToDate:date] && [_loadedSize isEqual:size]) {
        _pendingDate = nil;
        _pendingSize = nil;
        return;
    }
    if (!([_pendingDate isEqualToDate:date] && [_pendingSize isEqual:size])) {
        _pendingDate = date;
        _pendingSize = size;
        _pendingSince = NSProcessInfo.processInfo.systemUptime;
        return;
    }
    if (NSProcessInfo.processInfo.systemUptime - _pendingSince >= 0.35) {
        [self reloadFromDisk];
    }
}

- (void)broadcastStatus:(NSString *)message tone:(NSString *)tone {
    for (NSWindowController *controller in self.windowControllers) {
        if ([controller isKindOfClass:LSDocumentWindowController.class]) {
            [(LSDocumentWindowController *)controller showStatus:message tone:tone];
        }
    }
}

@end
