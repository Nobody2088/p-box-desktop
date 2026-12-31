// Offline only: exercise the same dictionary comparison and patch used under
// SCPreferencesLock. This executable never opens a system preferences session.
#import <Foundation/Foundation.h>
#import <assert.h>
#import "patch.h"

@interface ShortReader : NSObject
@property(nonatomic) int reads;
@end
@implementation ShortReader
- (NSData *)readDataOfLength:(NSUInteger)length {
 return [(@[@"[", @"]", @""])[self.reads++] dataUsingEncoding:NSUTF8StringEncoding];
}
@end

int main(void) {
 @autoreleasepool {
  assert([batchInput((id)[ShortReader new]) isEqual:[@"[]" dataUsingEncoding:NSUTF8StringEncoding]]);
  NSMutableDictionary *config = [@{@"HTTPSEnable":@1, @"HTTPSProxy":@"other", @"HTTPSPort":@9000,
                                  @"ProxyAutoConfigEnable":@1, @"SOCKSEnable":@1} mutableCopy];
  NSDictionary *before = [config copy];
  NSDictionary *off = @{@"on":@NO, @"host":@"", @"port":@0, @"auth":@NO};
  NSDictionary *on = @{@"on":@YES, @"host":@"127.0.0.1", @"port":@7890, @"auth":@NO};
  assert(patchProxy(config,@"webproxy",off,on));
  assert([config[@"HTTPEnable"] boolValue] && [config[@"HTTPPort"] intValue]==7890);
  assert(!patchProxy(config,@"webproxy",off,on));
  assert(!patchProxy(config,@"securewebproxy",off,on));
  assert(!patchProxy(config,@"unknown",off,on));
  assert(!patchProxy(config,@"webproxy",on,@{}));
  config[@"HTTPUser"]=@"test";
  assert(!patchProxy(config,@"webproxy",on,off));
  [config removeObjectForKey:@"HTTPUser"];
  assert(patchProxy(config,@"webproxy",on,off));
  assert(patchProxy(config,@"proxybypassdomains",@[],@[@"local"]));
  assert(!patchProxy(config,@"proxybypassdomains",@[],@[@"new"]));
  assert(patchProxy(config,@"proxybypassdomains",@[@"local"],@[]));
  assert([config isEqual:before]);
 }
 return 0;
}
