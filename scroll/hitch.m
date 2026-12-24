// Measures scrolling inside any simulator app, whatever it is written with.
// clang -dynamiclib, then launch with DYLD_INSERT_LIBRARIES and BENCH_OUT.
// A hitch is what a frame takes beyond its 1/60 s, on the main thread, while the
// conversation (a scroll view over 8000 points tall) moves under a finger or by its own speed.
#import <UIKit/UIKit.h>
#import <mach/mach.h>
#import <pthread.h>
typedef struct { double time, hitch, worst, distance, busy; int frames, late; } Pass;
@interface Bench : NSObject @end
static double footprint(void) {
  task_vm_info_data_t info; mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  task_info(mach_task_self(), TASK_VM_INFO, (task_info_t)&info, &count);
  return info.phys_footprint / 1048576.0;
}
/// What the main thread has worked so far, in seconds.
static double worked(void) {
  thread_basic_info_data_t info; mach_msg_type_number_t count = THREAD_BASIC_INFO_COUNT;
  thread_info(pthread_mach_thread_np(pthread_self()), THREAD_BASIC_INFO, (thread_info_t)&info, &count);
  return info.user_time.seconds + info.system_time.seconds + (info.user_time.microseconds + info.system_time.microseconds) / 1e6;
}
static double peak = 0, base = 0;
@implementation Bench {
  __weak UIScrollView *_list; CFTimeInterval _last, _looked; double _y, _worked; Pass _pass[2]; BOOL _moved; int _dir;
}
+ (void)load {
  if (!getenv("BENCH_OUT")) return;
  [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationDidFinishLaunchingNotification object:nil queue:nil usingBlock:^(NSNotification *n) {
    static Bench *bench; bench = [Bench new];
    [[CADisplayLink displayLinkWithTarget:bench selector:@selector(tick:)] addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
  }];
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    while (1) { double now = footprint(); if (now > peak) peak = now; usleep(10000); }
  });
}
- (UIScrollView *)find:(UIView *)view {
  if ([view isKindOfClass:UIScrollView.class] && ((UIScrollView *)view).contentSize.height > 8000) return (UIScrollView *)view;
  for (UIView *sub in view.subviews) { UIScrollView *found = [self find:sub]; if (found) return found; }
  return nil;
}
- (void)tick:(CADisplayLink *)link {
  CFTimeInterval now = link.timestamp;
  if (!_list && now - _looked > 0.5) {
    _looked = now;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes)
      if ([scene isKindOfClass:UIWindowScene.class]) for (UIWindow *w in ((UIWindowScene *)scene).windows) if (!_list) _list = [self find:w];
    if (_list) { base = footprint(); peak = base; }
  }
  UIScrollView *list = _list;
  if (!list) return;
  double y = list.contentOffset.y, moved = y - _y, gap = now - _last;
  double work = worked();
  BOOL moving = list.isTracking || list.isDecelerating;
  if (moving && _moved && gap < 5) {
    if (moved) _dir = moved > 0;
    Pass *p = &_pass[_dir];
    p->time += gap; p->busy += work - _worked; p->frames++; p->distance += fabs(moved);
    double late = gap - 1 / 60.0;
    if (late > 0.004) { p->hitch += late; p->late++; if (late > p->worst) p->worst = late; }
  } else if (!moving && _moved) [self write];
  _moved = moving; _last = now; _y = y; _worked = work;
}
- (void)write {
  NSMutableArray *all = [NSMutableArray new];
  for (int i = 0; i < 2; i++) { Pass p = _pass[i]; [all addObject:@{@"scrolled_s": @(p.time), @"hitch_ms": @(p.hitch * 1000), @"worst_ms": @(p.worst * 1000), @"busy_ms": @(p.busy * 1000), @"frames": @(p.frames), @"late": @(p.late), @"points": @(p.distance)}]; }
  NSDictionary *out = @{@"older": all[0], @"newer": all[1], @"base_mb": @(base), @"peak_mb": @(peak)};
  [[NSJSONSerialization dataWithJSONObject:out options:NSJSONWritingSortedKeys error:nil] writeToFile:@(getenv("BENCH_OUT")) atomically:YES];
}
@end
