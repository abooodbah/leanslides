#pragma once

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

// --trace-timing writes "LEANSLIDES_TIMING <event> <ms> [key=value ...]" to
// standard output, ms counted from the process start on the kernel's clock,
// as the Windows host does (src/windows/TestHooks.h).
void LSEnableTiming(void);
BOOL LSTimingEnabled(void);
void LSTraceTiming(NSString *event, NSString *_Nullable details);

// --exit-after-render=MS: MS from 0 to 600000, or -1 for anything else.
long LSParseExitAfterRender(NSString *argument);

NS_ASSUME_NONNULL_END
