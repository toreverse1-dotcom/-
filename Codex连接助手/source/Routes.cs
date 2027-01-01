using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.NetworkInformation;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

static class Store {
#if TEST || PREVIEW
    public static readonly string Home=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"sandbox-"+System.Diagnostics.Process.GetCurrentProcess().Id);
#else
    public static readonly string Home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CodexNoDramaMonitor");
#endif
    public static readonly string Events=Path.Combine(Home,"连接记录.txt");
    public static string FileAt(string f){return Path.Combine(Home,f);}
    public static void Note(string message){
        try{
            Directory.CreateDirectory(Home);
            if(File.Exists(Events)&&new FileInfo(Events).Length>384000)File.WriteAllLines(Events,File.ReadAllLines(Events).Reverse().Take(450).Reverse(),Encoding.UTF8);
            File.AppendAllText(Events,DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")+"    "+message+Environment.NewLine,Encoding.UTF8);
        }catch(IOException){}catch(UnauthorizedAccessException){}
    }
    public static bool Lan(){
        try{return NetworkInterface.GetAllNetworkInterfaces().Any(x=>x.OperationalStatus==OperationalStatus.Up&&
            (x.NetworkInterfaceType==NetworkInterfaceType.Wireless80211||x.NetworkInterfaceType==NetworkInterfaceType.Ethernet)&&
            !x.Name.Contains("NoDrama")&&x.GetIPProperties().GatewayAddresses.Count>0);}
        catch{return false;}
    }
    public static bool Tun(){return NetworkInterface.GetAllNetworkInterfaces().Any(x=>x.Name=="NoDramaVPN TUN"&&x.OperationalStatus==OperationalStatus.Up);}
}
class Profile {
    public int Id;public int[] Recent;
    // Old versions leave their settings behind. A missing active profile must never select an older one.
    internal static string FindProfile(string dir,string version){
        if(!NoDramaControl.Known(version))throw new InvalidOperationException("未验证客户端版本");
        var files=Directory.EnumerateDirectories(dir,"NoDramaVPN.exe_Url_*")
            .Select(x=>Path.Combine(x,version,"user.config")).Where(File.Exists).Take(2).ToArray();
        if(files.Length!=1)throw new InvalidOperationException("无法唯一确定当前版本的设置文件");
        return files[0];
    }
    internal static string PathName(){
        var dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"NoDramaVPN");
        return FindProfile(dir,NoDramaControl.VerifiedVersion());
    }
    static Regex Field(string key){return new Regex("(<setting\\s+name=\""+key+"\"\\s+serializeAs=\"String\">\\s*<value>)([^<>]{1,140})(</value>)",RegexOptions.CultureInvariant);}
    static string Value(string src,string key){
        var m=Field(key).Matches(src);
        return m.Count==1?m[0].Groups[2].Value:"";
    }
    public static Profile Parse(string s){
        int id=0;int.TryParse(Value(s,"selected_server_id"),out id);
        var ids=Value(s,"recently_used_server_ids").Split(':').Where(t=>Regex.IsMatch(t,"^[0-9]{1,6}$")).Select(int.Parse).Where(i=>i>0).Distinct().Take(12).ToArray();
        return new Profile{Id=id,Recent=ids};
    }
    public static Profile Read(){
        try {return Parse(File.ReadAllText(PathName(),new UTF8Encoding(false,true)));}
        catch{return new Profile{Id=0,Recent=new int[0]};}
    }
    public static string Edit(string src,int next,bool restore){
        var p=Parse(src);
        if(!restore&&!p.Recent.Contains(next))throw new InvalidOperationException("节点未在最近列表中");
        if(next<0||next>999999||Field("selected_server_id").Matches(src).Count!=1||!String.Equals(Value(src,"remember_last_connected_server"),"True",StringComparison.OrdinalIgnoreCase))throw new InvalidOperationException("客户端未保存上次节点");
        return Field("selected_server_id").Replace(src,m=>m.Groups[1].Value+next.ToString()+m.Groups[3].Value);
    }
    public static void Select(int next,int original){
        if(Process.GetProcessesByName("NoDramaVPN").Length!=0)throw new InvalidOperationException("客户端仍在运行");
        var path=PathName();
        if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)throw new InvalidOperationException();
        var bytes=File.ReadAllBytes(path);
        if(bytes.Length>150000)throw new InvalidOperationException();
        var enc=new UTF8Encoding(false,true);
        var src=enc.GetString(bytes);
        string dst=Edit(src,next,next==original);
        if(dst==src)return;
        if(Edit(dst,Parse(src).Id,true)!=src)throw new InvalidOperationException();
        string tmp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
        try{
            using(var f=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                var data=enc.GetBytes(dst);f.Write(data,0,data.Length);f.Flush(true);
            }
            if(Process.GetProcessesByName("NoDramaVPN").Length!=0||!String.Equals(path,PathName(),StringComparison.OrdinalIgnoreCase)||!File.ReadAllBytes(path).SequenceEqual(bytes))throw new InvalidOperationException("客户端刚更新配置");
            File.Replace(tmp,path,null);
        }finally{if(File.Exists(tmp))File.Delete(tmp);}
    }
}
class Rating {
    public int Id; public double N,Good,Secs;
    public DateTime Blocked,Last;
    public void Age(DateTime now){
        double scale=Math.Pow(0.5,Math.Max(0,(now-Last).TotalHours)/4.0);
        N*=scale;Good*=scale;Secs*=scale;Last=now;
    }
    public double Score(DateTime now){
        Age(now);
        double prior=Id==526?.79:Id==380?.51:Id==444?.25:.56;
        return ((Good+2*prior)/(N+2))-Math.Min(.12,Secs/Math.Max(1,Good)/110.0);
    }
}
class Pool {
    readonly Dictionary<int,Rating> all=new Dictionary<int,Rating>();
    static readonly string path=Store.FileAt("节点统计.tsv");
    public Rating Get(int i){Rating s;if(!all.TryGetValue(i,out s))all[i]=s=new Rating{Id=i,Last=DateTime.UtcNow};return s;}
    public void Load(){
        try{
            if(!File.Exists(path))return;
            foreach(var row in File.ReadAllLines(path).Take(150)){
                var v=row.Split('\t');if(v.Length!=6)continue;
                int id=int.Parse(v[0]);if(id<=0||id>999999)continue;
                var x=Get(id);
                x.N=Int32.Parse(v[1])/1000.0;x.Good=Int32.Parse(v[2])/1000.0;x.Secs=Int32.Parse(v[3])/1000.0;
                x.Last=new DateTime(long.Parse(v[4]),DateTimeKind.Utc);x.Blocked=new DateTime(long.Parse(v[5]),DateTimeKind.Utc);
                if(x.Blocked>DateTime.UtcNow.AddMinutes(20))x.Blocked=DateTime.MinValue;
            }
        }catch(Exception){all.Clear();}
    }
    public void Save(){
        try{
            Directory.CreateDirectory(Store.Home);
            File.WriteAllLines(path,all.Values.Select(x=>string.Join("\t",new object[]{x.Id,(int)(x.N*1000),(int)(x.Good*1000),(int)(x.Secs*1000),x.Last.Ticks,x.Blocked.Ticks})),Encoding.UTF8);
        }catch(IOException){}catch(UnauthorizedAccessException){}
    }
    public void Observe(int id,Reading r){
        if(id<1||!r.Tunnel||r.ProtectedStatus||r.LocalError)return;
        var s=Get(id);s.Age(DateTime.UtcNow);
        if(s.N>20){s.N*=.85;s.Good*=.85;s.Secs*=.85;}
        s.N++;
        if(r.Ok){s.Good++;s.Secs+=Math.Min(35,r.Total/1000.0);}
        Save();
    }
    public void Reject(int id){if(id<=0)return;var s=Get(id);s.Age(DateTime.UtcNow);s.N+=2;s.Blocked=DateTime.UtcNow.AddMinutes(12);Save();}
    public void Accept(int id){Get(id).Blocked=DateTime.MinValue;Save();}
    public int[] Order(Profile p){
        var now=DateTime.UtcNow;
        return p.Recent.Where(i=>i>0&&i!=p.Id).Distinct().Select(i=>Get(i)).OrderBy(s=>s.Blocked>now?1:0).ThenByDescending(s=>s.Score(now)).Select(s=>s.Id).ToArray();
    }
}
enum Next {Good,Recheck,Wait,Repair}
class Policy {
    public int Fail,Good;
    string token="";
    public void Reset(){Fail=Good=0;token="";}
    public Next Observe(Reading r,bool lan){
        if(!lan||r.ProtectedStatus||r.LocalError){Reset();return Next.Wait;}
        if(r.Token!=token){Fail=Good=0;token=r.Token;}
        if(r.Ok){++Good;Fail=0;return Next.Good;}
        ++Fail;Good=0;
        return Fail>=3?Next.Repair:Next.Recheck;
    }
    public static int Backoff(int n){return n<=1?120:n==2?240:n==3?480:900;}
}
