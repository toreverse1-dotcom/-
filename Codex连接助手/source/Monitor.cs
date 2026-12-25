using System;
using System.Net;
using System.IO;
using System.Net.Sockets;
using System.Net.NetworkInformation;
using System.Net.Security;
using System.Text;
using System.Text.RegularExpressions;
using System.Diagnostics;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using System.Collections.Generic;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]
class Reading {
    public bool Tunnel,Ok,ProtectedStatus,LocalError;
    public string Line="NoDrama",Stage="检查隧道",Reason="",Token="",Log="暂无记录";
    public long Dns=-1,Tcp=-1,Tls=-1,Web=-1,Total;
    public int Retry=-1, Models=-1, NetRetries, Latest;
    public static string Duration(long t) {return t<0?"—":(t<10?"<0.01 秒":(t/1000.0).ToString("0.00")+" 秒");}
    public string Summary(){return Line+" | "+Stage+" "+Reason+" | DNS "+Dns+" TCP "+Tcp+" TLS "+Tls+" HTTP "+Web+" | "+Log;}
}
class NetCheck {
    [DllImport("iphlpapi.dll")] static extern uint GetBestInterface(uint ip, out uint idx);
    static bool Via(IPAddress ip,int index){
        uint i;
        return GetBestInterface(BitConverter.ToUInt32(ip.GetAddressBytes(),0),out i)==0 && i==(uint)index;
    }
    static void ReadLine(Reading x){
        string f=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),@"NoDramaVPN\log\log.txt");
        try{
            using(var fs=new FileStream(f,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete)){
                fs.Seek(Math.Max(0,fs.Length-180000),SeekOrigin.Begin);
                using(var sr=new StreamReader(fs,Encoding.UTF8)){
                    string last=null; string line;
                    while((line=sr.ReadLine())!=null) if(line.Contains("Connection has been completed: Success: True,")) last=line;
                    if(last==null)return;
                    Match m=Regex.Match(last,@"ActualServer: ([\p{L}\d \-]{1,40}),[^,]+, ActualProtocol: (\w{1,18})");
                    if(m.Success){
                        x.Line=m.Groups[1].Value+"   /   "+m.Groups[2].Value;
                        x.Token+=" "+last.Substring(0,19);
                    }
                }
            }
        }catch(IOException){}catch(UnauthorizedAccessException){}
    }
    public static Reading Probe(Func<bool> cancelled=null){
        var x=new Reading();
        if(cancelled==null)cancelled=()=>false;
        try {
            if(cancelled())return x;
            var nic=NetworkInterface.GetAllNetworkInterfaces().FirstOrDefault(z=>z.Name=="NoDramaVPN TUN" && z.OperationalStatus==OperationalStatus.Up);
            if(nic==null){x.Reason="请先连接 NoDrama。连接后会自动复测。";return x;}
            var prop=nic.GetIPProperties();
            var ip=prop.UnicastAddresses.FirstOrDefault(z=>z.Address.AddressFamily==AddressFamily.InterNetwork);
            var id=prop.GetIPv4Properties().Index;
            if(ip==null || !Via(IPAddress.Parse("1.1.1.1"),id) || !Via(IPAddress.Parse("192.0.2.1"),id)){
                x.Reason="尚未检测到完整的 VPN 路由，已暂停网页测试。";return x;
            }
            x.Tunnel=true;x.Token=nic.Id+"/"+ip.Address.ToString();ReadLine(x);
            var sw=Stopwatch.StartNew();
            const string host="chatgpt.com";
            x.Stage="域名解析";
            if(cancelled())return x;
            var lookup=Dns.GetHostAddressesAsync(host);
            if(!lookup.Wait(14500))throw new TimeoutException();
            if(cancelled())return x;
            var dest=lookup.Result.FirstOrDefault(z=>z.AddressFamily==AddressFamily.InterNetwork && Via(z,id));
            x.Dns=sw.ElapsedMilliseconds;
            if(dest==null){x.Reason="没有找到经 NoDrama 到达的 IPv4 地址。";return x;}
            x.Stage="TCP 连接";
            using(var c=new TcpClient(new IPEndPoint(ip.Address,0))){
                c.ReceiveTimeout=7500;c.SendTimeout=7500;
                if(cancelled())return x;
            if(!c.ConnectAsync(dest,443).Wait(7500))throw new TimeoutException();
                x.Tcp=sw.ElapsedMilliseconds-x.Dns;
                x.Stage="TLS 握手";
                using(var s=new SslStream(c.GetStream(),false)){
                    s.ReadTimeout=7500;s.WriteTimeout=7500;
                    if(cancelled())return x;
            if(!s.AuthenticateAsClientAsync(host,null,System.Security.Authentication.SslProtocols.Tls12,false).Wait(7500)) throw new TimeoutException();
                    x.Tls=sw.ElapsedMilliseconds-x.Dns-x.Tcp;
                    x.Stage="网页响应";
                    byte[] req=Encoding.ASCII.GetBytes("GET /robots.txt HTTP/1.1\r\nHost: chatgpt.com\r\nUser-Agent: LocalConnectionCheck/1.0\r\nConnection: close\r\n\r\n");
                    if(cancelled())return x;
            s.Write(req,0,req.Length);
                    byte[] buf=new byte[128];int n=0;
                    while(n<12){
                        int read=s.Read(buf,n,buf.Length-n);
                        if(read==0)break;n+=read;
                    }
                    x.Total=sw.ElapsedMilliseconds;
                    x.Web=x.Total-x.Tls-x.Tcp-x.Dns;
                    var match=Regex.Match(Encoding.ASCII.GetString(buf,0,n),@"^HTTP/\d\.\d (\d{3})");
                    if(!match.Success){x.Reason="连接已关闭，未收到正常的 HTTP 响应。";return x;}
                    string code=match.Groups[1].Value;
                    x.Ok=code=="200";x.ProtectedStatus=!x.Ok;
                    if(!x.Ok)x.Reason="公开页面返回 HTTP "+code+"，请检查服务状态或访问限制。";
                    else x.Stage="收到响应";
                }
            }
        } catch(Exception e) {
            Exception root=e.GetBaseException();
            if(root is System.Security.Authentication.AuthenticationException){x.ProtectedStatus=true;x.Reason="证书验证或加密握手失败，暂停自动切换。";}
            else if(root is TimeoutException || root is SocketException && ((SocketException)root).SocketErrorCode==SocketError.TimedOut)x.Reason=x.Stage+"超时。";
            else if(root is SocketException||root is IOException)x.Reason=x.Stage+"失败，连接可能已中断。";
            else {x.LocalError=true;x.Reason=x.Stage+"未完成（"+root.GetType().Name+"）。";}
        } finally{try{ if(!cancelled())Counts.Read(x); }catch{ x.Log="暂时无法读取计数"; } }
        return x;
    }
}
static class Counts{
    const string lib="winsqlite3.dll";
    [DllImport(lib,CallingConvention=CallingConvention.Cdecl)] static extern int sqlite3_open_v2(byte[] path,out IntPtr db,int flags,IntPtr vfs);
    [DllImport(lib,CallingConvention=CallingConvention.Cdecl)] static extern int sqlite3_prepare_v2(IntPtr db,byte[] sql,int n,out IntPtr st,IntPtr end);
    [DllImport(lib,CallingConvention=CallingConvention.Cdecl)] static extern int sqlite3_step(IntPtr st);
    [DllImport(lib,CallingConvention=CallingConvention.Cdecl)] static extern int sqlite3_column_int(IntPtr st,int idx);
    [DllImport(lib,CallingConvention=CallingConvention.Cdecl)] static extern int sqlite3_finalize(IntPtr st);
    [DllImport(lib,CallingConvention=CallingConvention.Cdecl)] static extern int sqlite3_close(IntPtr db);
    static byte[] Cstr(string s){return Encoding.UTF8.GetBytes(s+"\0");}
    public static void Read(Reading x){
        var db=IntPtr.Zero;var st=IntPtr.Zero;
        string f=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),@".codex\logs_2.sqlite");
        if(!File.Exists(f))return;
        try{
            if(sqlite3_open_v2(Cstr(f),out db,1,IntPtr.Zero)!=0)return;
            const string sql="SELECT sum(target='codex_core::responses_retry' and level='WARN'),sum(target='codex_models_manager::manager' and level='ERROR'),sum(net),max(case when net then id else 0 end) FROM (SELECT id,level,target,ts,(target='codex_core::responses_retry' and level='WARN' and (feedback_log_body like '%request_timeout%' or feedback_log_body like '%connection failed%' or feedback_log_body like '%error_kind=\"stream\"%')) net FROM logs) WHERE ts >= cast(strftime('%s','now') as integer)-120";
            if(sqlite3_prepare_v2(db,Cstr(sql),-1,out st,IntPtr.Zero)!=0||sqlite3_step(st)!=100)return;
            x.Retry=sqlite3_column_int(st,0);x.Models=sqlite3_column_int(st,1);
            x.NetRetries=sqlite3_column_int(st,2);x.Latest=sqlite3_column_int(st,3);x.Log="回答重试 "+x.Retry+" 次     ·     模型列表报错 "+x.Models+" 次";
        }catch(DllNotFoundException){}catch(EntryPointNotFoundException){}
        finally{ if(st!=IntPtr.Zero)sqlite3_finalize(st);if(db!=IntPtr.Zero)sqlite3_close(db); }
    }
}


