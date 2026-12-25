using System;
using System.IO;
using System.Linq;
using System.Threading;
class Test {
 static void Expect(bool ok,string name){if(!ok)throw new Exception(name);Console.WriteLine("OK "+name);}
 static void Main(string[] args){
   bool offline=args.Contains("--offline");
   Faults.Run();
   if(!offline){
     var cfg=Profile.Read();
     Expect(cfg.Id>0&&cfg.Recent.Length>1,"read only current id "+cfg.Id+" and "+cfg.Recent.Length+" recent");
     Expect(NoDramaControl.Verified(),"client version matches");
   }
   string fake="<setting name=\"selected_server_id\" serializeAs=\"String\">\r\n<value>380</value></setting>\r\n<setting name=\"remember_last_connected_server\" serializeAs=\"String\"><value>True</value></setting>\r\n<setting name=\"recently_used_server_ids\" serializeAs=\"String\"><value>380:526:444</value></setting>";
   string updated=Profile.Edit(fake,526,false);
   Expect(Profile.Parse(updated).Id==526&&Profile.Edit(updated,380,false)==fake,"only selected_server_id changed and restored");
   bool refused=false;try{Profile.Edit(fake,334,false);}catch(InvalidOperationException){refused=true;} Expect(refused,"reject other node");
   var pool=new Pool();
   Expect(pool.Order(Profile.Parse(fake))[0]==526,"choose best initial node");
   pool.Get(526).Blocked=DateTime.UtcNow.AddMinutes(1);
   Expect(pool.Order(Profile.Parse(fake))[0]==444,"avoid failed node");
   var good=new Reading{Tunnel=true,Ok=true,Token="a"};var fail=new Reading{Tunnel=true,Token="a"};var ctrl=new Policy();
   Expect(ctrl.Observe(fail,true)==Next.Recheck&&ctrl.Observe(good,true)==Next.Good&&ctrl.Observe(fail,true)==Next.Recheck&&ctrl.Observe(fail,true)==Next.Recheck,"single failure does not switch");
   Expect(ctrl.Observe(fail,true)==Next.Repair,"three consecutive HTTPS failures");
   Expect(ctrl.Observe(fail,false)==Next.Wait&&ctrl.Fail==0,"lost underlying network");
   Expect(ctrl.Observe(new Reading{Tunnel=true,ProtectedStatus=true},true)==Next.Wait,"HTTP error or certificate issue");
   ctrl.Observe(fail,true);ctrl.Observe(fail,true);
   Expect(ctrl.Observe(new Reading{Tunnel=true,Token="b"},true)==Next.Recheck,"different route reset");
   var off=new Reading();
   Expect(ctrl.Observe(off,true)==Next.Recheck&&ctrl.Observe(off,true)==Next.Recheck&&ctrl.Observe(off,true)==Next.Repair,"VPN down");
   var rs=new RetrySignal();var t=DateTime.UtcNow;
   good.Latest=77;good.NetRetries=4;
   Expect(!rs.Check(good,t)&&!rs.Check(good,t.AddSeconds(40))&&!rs.Check(good,t.AddSeconds(80)),"old retries ignored");
   good.Latest=78;Expect(!rs.Check(good,t.AddSeconds(120)),"two retry groups insufficient");
   good.Latest=80;Expect(rs.Check(good,t.AddSeconds(160)),"persistent retry signals");
   Expect(Policy.Backoff(3)==480&&Policy.Backoff(8)==900,"limited retries");
   if(!offline){
     Expect(Store.Lan(),"network gateway present");
     Console.WriteLine(string.Join(",",pool.Order(Profile.Read())));
     var data=NetCheck.Probe();Console.WriteLine(data.Summary());
   }
 }
}
