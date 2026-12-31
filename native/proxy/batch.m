// One locked SystemConfiguration transaction for HTTP, HTTPS and exclusions.
// No arguments, paths or credentials. Input comes from the main process only.
#import <Security/Authorization.h>
#import <SystemConfiguration/SystemConfiguration.h>
#import "patch.h"

enum { Unavailable = 2, Conflict = 3, Failed = 4 };

static int commit(SCPreferencesRef prefs, NSDictionary *groups) {
 SCNetworkSetRef set = SCNetworkSetCopyCurrent(prefs);
 if (!set) return Conflict;
 NSArray *services = CFBridgingRelease(SCNetworkSetCopyServices(set));
 CFRelease(set);
 NSUInteger matched = 0;
 BOOL dirty = NO;
 for (id item in services) {
  SCNetworkServiceRef service = (__bridge SCNetworkServiceRef)item;
  NSString *identifier = (__bridge NSString *)SCNetworkServiceGetServiceID(service);
  NSArray *changes = identifier ? groups[identifier] : nil;
  if (!changes) continue;
  if (!SCNetworkServiceGetEnabled(service)) return Conflict;
  NSString *name = (__bridge NSString *)SCNetworkServiceGetName(service);
  SCNetworkProtocolRef protocol = SCNetworkServiceCopyProtocol(service,kSCNetworkProtocolTypeProxies);
  if (!protocol) return Conflict;
  @try {
   NSDictionary *old = (__bridge NSDictionary *)SCNetworkProtocolGetConfiguration(protocol);
   NSMutableDictionary *config = [old mutableCopy] ?: [NSMutableDictionary dictionary];
   BOOL changed = NO;
   for (NSDictionary *change in changes) {
    NSDictionary *key = change[@"key"];
    if (![name isEqual:key[@"service"]] || !patchProxy(config,key[@"kind"],change[@"expected"],change[@"value"])) return Conflict;
    if (![change[@"expected"] isEqual:change[@"value"]]) changed = YES;
   }
   if (changed && !SCNetworkProtocolSetConfiguration(protocol,(__bridge CFDictionaryRef)config)) return Failed;
   dirty |= changed;
   matched++;
  } @finally { CFRelease(protocol); }
 }
 // Until CommitChanges, all edits are confined to our private session.
 if (!matched || matched != groups.count) return Conflict;
 if (dirty && !SCPreferencesCommitChanges(prefs)) return Failed;
 if (!SCPreferencesApplyChanges(prefs)) return Failed;
 return 0;
}

int main(void) {
 @autoreleasepool {
  NSData *input = batchInput([NSFileHandle fileHandleWithStandardInput]);
  if (!input.length) return Failed;
  NSArray *changes = [NSJSONSerialization JSONObjectWithData:input options:0 error:NULL];
  if (![changes isKindOfClass:NSArray.class] || !changes.count) return Failed;
  NSMutableDictionary *groups = [NSMutableDictionary dictionary];
  for (NSDictionary *change in changes) {
   if (![change isKindOfClass:NSDictionary.class] || ![change[@"key"] isKindOfClass:NSDictionary.class]) return Failed;
   NSString *identifier = change[@"key"][@"serviceId"];
   if (![identifier isKindOfClass:NSString.class] || !identifier.length) return Failed;
   if (!groups[identifier]) groups[identifier] = [NSMutableArray array];
   [groups[identifier] addObject:change];
  }
  // No interaction flag: if the normal user session lacks permission, leave
  // everything untouched and let the existing networksetup adapter handle it.
  AuthorizationItem right = {"system.preferences.network",0,NULL,0};
  AuthorizationRights rights = {1,&right};
  AuthorizationRef auth = NULL;
  if (AuthorizationCreate(&rights,kAuthorizationEmptyEnvironment,kAuthorizationFlagExtendRights,&auth) != errAuthorizationSuccess) return Unavailable;
  SCPreferencesRef prefs = SCPreferencesCreateWithAuthorization(NULL,CFSTR("P-BOX Proxy"),NULL,auth);
  int result = Unavailable;
  if (prefs) {
   if (SCPreferencesLock(prefs,false)) {
    result = commit(prefs,groups);
    SCPreferencesUnlock(prefs);
   } else if (SCError() != kSCStatusAccessError) result = Failed;
   CFRelease(prefs);
  }
  AuthorizationFree(auth,kAuthorizationFlagDefaults);
  return result;
 }
}
