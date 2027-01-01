using System;
using System.IO;
using System.Linq;
using System.Threading;
class Test {
 static void Expect(bool ok,string name){if(!ok)throw new Exception(name);Console.WriteLine("OK "+name);}
 static bool RefusesProfile(string root,string version){
   try{Profile.FindProfile(root,version);return false;}catch(InvalidOperationException){return true;}
 }
 static void Compatibility(){
   const string older="1.2.2.3", current="1.2.3.6";
   const string oldHash="BB564C17F5095A464715D71C50D5D3274280F0FB798A2E8906D3C68AF735C166", newHash="C5D101B6BB5A9C02AA38256D275F23EE2DC449C91806368C8D261E1C67B23E0E";
   Expect(NoDramaControl.Matches(older,oldHash),"retain verified 1.2.2.3");
   Expect(NoDramaControl.Matches(current,newHash),"recognize verified 1.2.3.6");
   Expect(!NoDramaControl.Matches(older,newHash)&&!NoDramaControl.Matches(current,oldHash),"reject mismatched builds");
   Expect(!NoDramaControl.Matches(current,new string('0',64))&&!NoDramaControl.Matches("1.2.3.7",newHash)&&!NoDramaControl.Matches(null,null),"reject unverified clients");
   string root=Path.Combine(Store.Home,"versions-"+Guid.NewGuid().ToString("N"));
   var one=Path.Combine(root,"NoDramaVPN.exe_Url_test");
   string oldFile=Path.Combine(one,older,"user.config"),curFile=Path.Combine(one,current,"user.config");
   Directory.CreateDirectory(Path.GetDirectoryName(oldFile));
   File.WriteAllText(oldFile,"old");
   Expect(RefusesProfile(root,current),"never use old settings when new profile is absent");
   Directory.CreateDirectory(Path.GetDirectoryName(curFile));File.WriteAllText(curFile,"new");
   File.SetLastWriteTimeUtc(curFile,DateTime.UtcNow.AddDays(-1));
   Expect(Profile.FindProfile(root,current)==curFile&&Profile.FindProfile(root,older)==oldFile,"select matching build regardless of mtime");
   Expect(RefusesProfile(root,null)&&RefusesProfile(root,".."),"require recognized profile directory");
   var other=Directory.CreateDirectory(Path.Combine(root,"NoDramaVPN.exe_Url_other",current));
   File.WriteAllText(Path.Combine(other.FullName,"user.config"),"duplicate");
   Expect(RefusesProfile(root,current)&&Profile.FindProfile(root,older)==oldFile,"fail closed on ambiguous active profiles");
 }
 static void Main(string[] args){
   bool offline=args.Contains("--offline");
   Compatibility();
   Faults.Run();
   if(!offline){
     var cfg=Profile.Read();
     Expect(cfg.Id>0&&cfg.Recent.Length>1,"read only current id "+cfg.Id+" and "+cfg.Recent.Length+" recent");
     string version=NoDramaControl.VerifiedVersion();
     Expect(version!=null&&new FileInfo(Profile.PathName()).Directory.Name==version,"active profile matches verified NoDrama "+version);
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
