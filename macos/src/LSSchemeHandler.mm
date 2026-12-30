#import "LSSchemeHandler.h"

#import "LSDocument.h"
#import "LSTiming.h"

#include "core/DeckUrl.h"
#include "core/SlideCore.h"

#include <filesystem>
#include <string>

NSString *const LSAppScheme = @"leanslides";

namespace {

constexpr unsigned long long kMaximumAssetBytes = 64ULL * 1024ULL * 1024ULL;
NSString *const LSAppOrigin = @"leanslides://app";
NSString *const LSDeckPrefix = @"leanslides://app/deck/";

NSDictionary<NSString *, NSString *> *AssetTypes(void) {
    static NSDictionary<NSString *, NSString *> *types;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      types = @{
          @"html" : @"text/html; charset=utf-8",
          @"css" : @"text/css; charset=utf-8",
          @"js" : @"text/javascript; charset=utf-8",
          @"json" : @"application/json; charset=utf-8",
          @"woff2" : @"font/woff2",
          @"woff" : @"font/woff",
          @"ttf" : @"font/ttf",
          @"otf" : @"font/otf",
          @"svg" : @"image/svg+xml",
          @"png" : @"image/png",
      };
    });
    return types;
}

BOOL IsAppURL(NSURL *URL) {
    return [URL.scheme.lowercaseString isEqualToString:LSAppScheme] &&
           [URL.host.lowercaseString isEqualToString:@"app"] && URL.port == nil &&
           URL.user == nil && URL.password == nil;
}

// The decoded asset path below the origin, or nil for anything unexpected:
// NUL, a backslash, a dot segment, or a character the Windows host refuses.
NSString *AssetPath(NSURL *URL) {
    // As on Windows, a query or fragment does not change which file answers.
    NSURLComponents *components = [NSURLComponents componentsWithURL:URL resolvingAgainstBaseURL:NO];
    NSString *encoded = components.percentEncodedPath;
    if (encoded == nil || [encoded.lowercaseString containsString:@"%00"]) {
        return nil;
    }
    NSString *decoded = encoded.stringByRemovingPercentEncoding;
    if (decoded == nil || ![decoded hasPrefix:@"/"] || decoded.length < 2) {
        return nil;
    }
    decoded = [decoded substringFromIndex:1];
    NSCharacterSet *allowed = [NSCharacterSet
        characterSetWithCharactersInString:@"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
                                           @"0123456789._-/"];
    if ([decoded rangeOfCharacterFromSet:allowed.invertedSet].location != NSNotFound) {
        return nil;
    }
    for (NSString *segment in [decoded componentsSeparatedByString:@"/"]) {
        if (segment.length == 0 || [segment isEqualToString:@"."] || [segment isEqualToString:@".."]) {
            return nil;
        }
    }
    return decoded;
}

NSHTTPURLResponse *Response(NSURL *URL, NSInteger status, NSString *type, NSUInteger length) {
    NSDictionary<NSString *, NSString *> *headers = @{
        @"Content-Type" : type,
        @"Content-Length" : [NSString stringWithFormat:@"%lu", static_cast<unsigned long>(length)],
        @"Cache-Control" : @"no-store",
        @"X-Content-Type-Options" : @"nosniff",
        // Fetches and fonts may be treated as CORS requests on a custom
        // scheme; only the app origin itself is named, never "*".
        @"Access-Control-Allow-Origin" : LSAppOrigin,
    };
    return [[NSHTTPURLResponse alloc] initWithURL:URL
                                       statusCode:status
                                      HTTPVersion:@"HTTP/1.1"
                                     headerFields:headers];
}

}  // namespace

@implementation LSSchemeHandler {
    NSURL *_assetRoot;
    NSMutableArray<NSString *> *_answeredPaths;
}

- (NSArray<NSString *> *)answeredPaths {
    NSArray<NSString *> *paths = [_answeredPaths copy];
    return paths != nil ? paths : @[];
}

- (instancetype)initWithAssetRoot:(NSURL *)assetRoot {
    self = [super init];
    if (self != nil) {
        _assetRoot = assetRoot.URLByResolvingSymlinksInPath;
    }
    return self;
}

- (NSData *)assetForURL:(NSURL *)URL type:(NSString **)type {
    NSString *relative = AssetPath(URL);
    NSString *mime = AssetTypes()[relative.pathExtension.lowercaseString];
    if (relative == nil || mime == nil) {
        return nil;
    }
    NSURL *candidate = [[_assetRoot URLByAppendingPathComponent:relative] URLByStandardizingPath];
    candidate = candidate.URLByResolvingSymlinksInPath;
    if (!leanslides::core::IsPathWithin(std::filesystem::path(_assetRoot.fileSystemRepresentation),
                                        std::filesystem::path(candidate.fileSystemRepresentation))) {
        return nil;
    }
    NSNumber *regular = nil;
    NSNumber *size = nil;
    if (![candidate getResourceValue:&regular forKey:NSURLIsRegularFileKey error:nil] ||
        !regular.boolValue ||
        ![candidate getResourceValue:&size forKey:NSURLFileSizeKey error:nil] ||
        size.unsignedLongLongValue > kMaximumAssetBytes) {
        return nil;
    }
    *type = mime;
    return [NSData dataWithContentsOfURL:candidate options:NSDataReadingMappedIfSafe error:nil];
}

- (NSData *)deckForURL:(NSURL *)URL type:(NSString **)type {
    NSString *absolute = URL.absoluteString;
    if (![absolute hasPrefix:LSDeckPrefix]) {
        return nil;
    }
    const char *rest = [absolute substringFromIndex:LSDeckPrefix.length].UTF8String;
    const auto request = leanslides::core::ParseDeckPath(rest != nullptr ? rest : "");
    LSDocument *document = self.document;
    if (!request || document == nil) {
        return nil;
    }
    std::string body;
    std::string contentType;
    if (![document answerDeckRequest:*request body:body contentType:contentType]) {
        return nil;
    }
    *type = @(contentType.c_str());
    return [NSData dataWithBytes:body.data() length:body.size()];
}

- (void)webView:(WKWebView *)webView startURLSchemeTask:(id<WKURLSchemeTask>)task {
    (void)webView;
    NSURL *URL = task.request.URL;
    NSString *method = task.request.HTTPMethod;
    NSData *body = nil;
    NSString *type = @"text/plain";
    if (IsAppURL(URL) && (method == nil || [method isEqualToString:@"GET"])) {
        if ([URL.absoluteString hasPrefix:LSDeckPrefix]) {
            body = [self deckForURL:URL type:&type];
        } else {
            body = [self assetForURL:URL type:&type];
            if (LSTimingEnabled()) {
                LSTraceTiming(@"asset-served", [NSString stringWithFormat:@"path=%@", URL.path]);
            }
        }
    }
    if (body == nil) {
        [task didReceiveResponse:Response(URL, 404, @"text/plain", 0)];
        [task didReceiveData:[NSData data]];
        [task didFinish];
        return;
    }
    if (_recordsRequests) {
        if (_answeredPaths == nil) {
            _answeredPaths = [NSMutableArray array];
        }
        NSString *absolute = URL.absoluteString;
        NSString *prefix = [LSAppOrigin stringByAppendingString:@"/"];
        if ([absolute hasPrefix:prefix]) {
            [_answeredPaths addObject:[absolute substringFromIndex:prefix.length]];
        }
    }
    [task didReceiveResponse:Response(URL, 200, type, body.length)];
    [task didReceiveData:body];
    [task didFinish];
}

- (void)webView:(WKWebView *)webView stopURLSchemeTask:(id<WKURLSchemeTask>)task {
    (void)webView;
    (void)task;
}

@end
