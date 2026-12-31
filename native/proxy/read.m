// Per-transaction read-only view. Never request authorization, copy user
// credentials, mutate a preferences dictionary or commit system changes.
#import <Foundation/Foundation.h>
#import <SystemConfiguration/SystemConfiguration.h>
static NSDictionary *snapshot(void) {
 SCPreferencesRef prefs=SCPreferencesCreate(NULL,CFSTR("P-BOX Proxy Reader"),NULL);
 if (!prefs) return nil;
 SCNetworkSetRef set=SCNetworkSetCopyCurrent(prefs);
 NSArray *services=set?CFBridgingRelease(SCNetworkSetCopyServices(set)):nil;
 if(set) CFRelease(set);
 NSMutableDictionary *result=[NSMutableDictionary dictionary];
 for(id obj in services){
  SCNetworkServiceRef service=(__bridge SCNetworkServiceRef)obj;
  if(!SCNetworkServiceGetEnabled(service))continue;
  NSString *name=(__bridge NSString *)SCNetworkServiceGetName(service);
  if(!name || result[name]) { result=nil;break; }
  SCNetworkProtocolRef protocol=SCNetworkServiceCopyProtocol(service,kSCNetworkProtocolTypeProxies);
  if(!protocol){continue;}
  NSDictionary *values=(__bridge NSDictionary *)SCNetworkProtocolGetConfiguration(protocol);
  NSMutableDictionary *row=[NSMutableDictionary dictionary];
  row[@"serviceId"]=(__bridge NSString *)SCNetworkServiceGetServiceID(service);
  for(NSString *kind in @[@"HTTP",@"HTTPS"]){
    id host=values[[kind stringByAppendingString:@"Proxy"]]?:@"";
    id port=values[[kind stringByAppendingString:@"Port"]]?:@0;
    BOOL auth=(values[[kind stringByAppendingString:@"User"]]!=nil||
               values[[kind stringByAppendingString:@"Password"]]!=nil);
    if(![host isKindOfClass:NSString.class]||![port isKindOfClass:NSNumber.class]){ row=nil;break; }
    row[[kind isEqual:@"HTTP"]?@"webproxy":@"securewebproxy"]=@{@"host":host,@"port":port,@"on":@([values[[kind stringByAppendingString:@"Enable"]] boolValue]),@"auth":@(auth)};
  }
  NSArray *exceptions=values[@"ExceptionsList"]?:@[];
  if(row && [exceptions isKindOfClass:NSArray.class]){
    row[@"proxybypassdomains"]=exceptions; result[name]=row;
  }
  CFRelease(protocol);
 }
 CFRelease(prefs);
 return result;
}
int main(void){
 int c;
 while((c=getchar())!=EOF){
  if(c!='?')return 2;
  @autoreleasepool{
   NSDictionary *data=snapshot();
   if(!data)return 3;
   NSData *json=[NSJSONSerialization dataWithJSONObject:data options:0 error:NULL];
   if(!json||json.length>1024*1024)return 4;
   fwrite(json.bytes,1,json.length,stdout);putchar('\n');fflush(stdout);
  }
 }
 return 0;
}
