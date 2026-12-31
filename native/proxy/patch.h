#import <Foundation/Foundation.h>

static NSData *batchInput(NSFileHandle *stream) {
 const NSUInteger limit = 1024 * 1024;
 NSMutableData *data = [NSMutableData data];
 while (data.length <= limit) {
  NSData *part = [stream readDataOfLength:MIN(16384,limit+1-data.length)];
  if (!part.length) return data;
  [data appendData:part];
 }
 return nil;
}

static BOOL domainsValid(id list) {
 if (![list isKindOfClass:NSArray.class]) return NO;
 for (id name in list) if (![name isKindOfClass:NSString.class]) return NO;
 return YES;
}

static BOOL endpointValid(id v) {
 if (![v isKindOfClass:NSDictionary.class] || ![v[@"host"] isKindOfClass:NSString.class] ||
     ![v[@"port"] isKindOfClass:NSNumber.class] || ![v[@"auth"] isEqual:@NO] ||
     !([v[@"on"] isEqual:@NO] || [v[@"on"] isEqual:@YES])) return NO;
 int port = [v[@"port"] intValue];
 return [v[@"port"] isEqual:@(port)] && port >= 0 && port <= 65535 &&
        (![v[@"on"] boolValue] || (port && [v[@"host"] length]));
}

// Called on a private copy of the locked service dictionary. Never replace
// PAC, SOCKS, authentication or any other unrelated preferences.
static BOOL patchProxy(NSMutableDictionary *config, NSString *kind, id expected, id value) {
 if ([kind isEqual:@"proxybypassdomains"]) {
  NSArray *actual = config[@"ExceptionsList"] ?: @[];
  if (!domainsValid(actual) || !domainsValid(expected) || !domainsValid(value) ||
      ![[NSCountedSet setWithArray:actual] isEqual:[NSCountedSet setWithArray:expected]]) return NO;
  if ([value count]) config[@"ExceptionsList"] = value;
  else [config removeObjectForKey:@"ExceptionsList"];
  return YES;
 }
 NSString *prefix = [kind isEqual:@"webproxy"] ? @"HTTP" : [kind isEqual:@"securewebproxy"] ? @"HTTPS" : nil;
 if (!prefix || !endpointValid(expected) || !endpointValid(value) ||
     config[[prefix stringByAppendingString:@"User"]] || config[[prefix stringByAppendingString:@"Password"]]) return NO;
 NSString *enable = [prefix stringByAppendingString:@"Enable"];
 NSString *host = [prefix stringByAppendingString:@"Proxy"];
 NSString *port = [prefix stringByAppendingString:@"Port"];
 if (![(config[host] ?: @"") isEqual:expected[@"host"]] || ![(config[port] ?: @0) isEqual:expected[@"port"]] ||
     [config[enable] boolValue] != [expected[@"on"] boolValue]) return NO;
 if ([value[@"host"] length]) config[host] = value[@"host"];
 else [config removeObjectForKey:host];
 if ([value[@"port"] intValue]) config[port] = value[@"port"];
 else [config removeObjectForKey:port];
 if ([value[@"on"] boolValue] || config[host]) config[enable] = @([value[@"on"] intValue]);
 else [config removeObjectForKey:enable];
 return YES;
}
