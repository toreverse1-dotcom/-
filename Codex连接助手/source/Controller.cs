using System;
using System.IO;
using System.IO.Pipes;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Runtime.InteropServices;
using System.Linq;
using System.Text;
using System.Net.NetworkInformation;
using System.Windows.Automation;
using E=System.Windows.Automation.AutomationElement;
using System.Security.AccessControl;

static class NoDramaControl {
    // Keep version, approved executable and settings folder coupled. Never trust the version string alone.
    static readonly System.Collections.Generic.Dictionary<string,string> Builds=
        new System.Collections.Generic.Dictionary<string,string>(StringComparer.Ordinal) {
            { "1.2.2.3", "BB564C17F5095A464715D71C50D5D3274280F0FB798A2E8906D3C68AF735C166" },
            { "1.2.3.6", "C5D101B6BB5A9C02AA38256D275F23EE2DC449C91806368C8D261E1C67B23E0E" }
        };
    static readonly string Dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),"NoDramaVPN");
    static readonly string FileName=Path.Combine(Dir,"NoDramaVPN.exe");
    internal static bool Known(string version){return !String.IsNullOrEmpty(version)&&Builds.ContainsKey(version);}
    internal static bool Matches(string version,string digest){
        return Known(version)&&String.Equals(Builds[version],digest,StringComparison.OrdinalIgnoreCase);
    }
    static string InstalledVersion(){
        var v=FileVersionInfo.GetVersionInfo(FileName);
        return new Version(v.FileMajorPart,v.FileMinorPart,v.FileBuildPart,v.FilePrivatePart).ToString();
    }
    internal static string VerifiedVersion(){
        try{
            using(var f=new FileStream(FileName,FileMode.Open,FileAccess.Read,FileShare.Read))
            using(var h=SHA256.Create()){
                var v=InstalledVersion();
                if(!Known(v))return null;
                return Matches(v,BitConverter.ToString(h.ComputeHash(f)).Replace("-",""))?v:null;
            }
        }catch(IOException){return null;}
        catch(UnauthorizedAccessException){return null;}
        catch(System.ComponentModel.Win32Exception){return null;}
        catch(CryptographicException){return null;}
    }
    internal static bool Verified(){return VerifiedVersion()!=null;}
    internal static string CompatibilityHint(){
        try{
            if(!File.Exists(FileName))return "未找到 NoDramaVPN，请检查客户端安装位置。";
            string v=InstalledVersion();
            if(Known(v))return "NoDrama "+v+" 文件未通过校验，请检查安装或重新安装官方客户端。";
            return "暂不支持 NoDrama "+v+"。请先手动连接，再检查连接助手更新。";
        }catch(Exception){return "无法验证 NoDrama。请检查安装位置或手动连接。";}
    }
    [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetNamedPipeServerProcessId(Microsoft.Win32.SafeHandles.SafePipeHandle pipe,out uint id);
    [DllImport("user32.dll")]static extern bool ShowWindowAsync(IntPtr hwnd,int mode);
    [DllImport("user32.dll")]static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint id);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr hwnd,StringBuilder title,int max);
    delegate bool Visitor(IntPtr hwnd,IntPtr param);
    [DllImport("user32.dll")]static extern bool EnumWindows(Visitor visitor,IntPtr param);
    static readonly int Session=Process.GetCurrentProcess().SessionId;
    static bool Admin(){return new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator);}
    static Process Target(){
        var procs=Process.GetProcessesByName("NoDramaVPN").Where(p=>p.SessionId==Session).ToArray();
        if(procs.Length==0)return null;
        if(procs.Length!=1||!String.Equals(procs[0].MainModule.FileName,FileName,StringComparison.OrdinalIgnoreCase))throw new InvalidOperationException("ambiguous");
        return procs[0];
    }
    static E Root(Process p,bool show){
        IntPtr win=IntPtr.Zero;
        EnumWindows(delegate(IntPtr h,IntPtr unused){
            uint pid;GetWindowThreadProcessId(h,out pid);
            if(pid==p.Id){
                var title=new StringBuilder(80);GetWindowText(h,title,80);
                if(title.ToString()=="NoDramaVPN"){win=h;return false;}
            }
            return true;
        },IntPtr.Zero);
        if(win==IntPtr.Zero)return null;
        if(show&&(IsIconic(win)||!IsWindowVisible(win))){ShowWindowAsync(win,4);Thread.Sleep(550);}
        E r=E.FromHandle(win);
        if(r.Current.ProcessId!=p.Id||r.Current.Name!="NoDramaVPN"||r.Current.FrameworkId!="WPF"||!r.Current.IsEnabled)return null;
        return r;
    }
    static E Button(E r,string name) {
        if(r==null)return null;
        var b=r.FindFirst(TreeScope.Descendants,new PropertyCondition(E.AutomationIdProperty,name));
        if(b==null||b.Current.ProcessId!=r.Current.ProcessId ||b.Current.ControlType!=ControlType.Button ||!b.Current.IsEnabled||b.Current.BoundingRectangle.IsEmpty||b.Current.BoundingRectangle.Width<1)return null;
        return b;
    }
    static void Invoke(E b){
        object obj;
        if(b==null||!b.TryGetCurrentPattern(InvokePattern.Pattern,out obj))throw new InvalidOperationException();
        ((InvokePattern)obj).Invoke();
    }
    static string State(E root){
        if(root==null)return "WAIT";
        if(Button(root,"ConnectingButton")!=null||Button(root,"DisconnectingButton")!=null)return "BUSY";
        bool up=Button(root,"DisconnectButton")!=null,down=Button(root,"ConnectButton")!=null;
        if(up&&down)return "WAIT";
        if(up)return "UP";
        if(down)return "DOWN";
        if(Button(root,"ErrorButton")!=null)return "ERROR";
        return "WAIT";
    }
    static bool Idle(){
        if(NetworkInterface.GetAllNetworkInterfaces().Any(n=>n.Name=="NoDramaVPN TUN"&&n.OperationalStatus==OperationalStatus.Up))return false;
        foreach(string name in new[]{"openvpn","xray","openconnect"}){
            foreach(var p in Process.GetProcessesByName(name)){
                using(p)if(p.SessionId==Session && p.MainModule.FileName.StartsWith(Dir+"\\",StringComparison.OrdinalIgnoreCase))return false;
            }
        }
        return true;
    }
    static string Dispatch(string op){
        if(!Verified())return "VERSION";
        if(op=="HELLO")return "READY";
        using(Process p=Target()){
            if(p==null){
                if(op=="OPEN"){
                    Process.Start(new ProcessStartInfo(FileName){WorkingDirectory=Dir,UseShellExecute=false});
                    return "STARTING";
                }
                return "CLOSED";
            }
            E r=Root(p,op!="STATUS");
            if(r==null)return "WAIT";
            string state=State(r);
            if(op=="HOME"&&state=="WAIT"){
                var home=Button(r,"HomeButton");
                if(home!=null){Invoke(home);return "SHOWING";}
            }
            if(op=="DISCONNECT"&&state=="UP"){Invoke(Button(r,"DisconnectButton"));return "STOPPING";}
            if(op=="CONNECT"&&state=="DOWN"){Invoke(Button(r,"ConnectButton"));return "CONNECTING";}
            if(op=="IDLECLOSE"&&(state=="DOWN"||state=="ERROR")&&Idle()){
                Thread.Sleep(650);
                if(!Idle()||p.HasExited||State(Root(p,false))!=state)return "WAIT";
                var h=p.MainWindowHandle;
                if(h!=IntPtr.Zero)p.CloseMainWindow();
                if(p.WaitForExit(1750))return "CLOSED";
                if(!Idle())return "WAIT";
                var hidden=Root(p,false);
                if(hidden!=null){string now=State(hidden);if(now=="UP"||now=="BUSY")return "BUSY";}
                if(!p.HasExited&&String.Equals(p.MainModule.FileName,FileName,StringComparison.OrdinalIgnoreCase)){
                    p.Kill();
                    if(p.WaitForExit(4000))return "CLOSED";
                }
                return "WAIT";
            }
            return state;
        }
    }
    public static int Run(string token){
        Guid g;
        if(!Guid.TryParseExact(token,"N",out g)||!Admin())return 3;
        try{
            using(var pipe=new NamedPipeClientStream(".","Ndcx-"+g.ToString("N"),PipeDirection.InOut,PipeOptions.None,TokenImpersonationLevel.Identification)){
                pipe.Connect(10000);
                uint server;if(!GetNamedPipeServerProcessId(pipe.SafePipeHandle,out server))return 5;
                using(var owner=Process.GetProcessById((int)server)){
                    if(owner.SessionId!=Session||!String.Equals(owner.MainModule.FileName,Process.GetCurrentProcess().MainModule.FileName,StringComparison.OrdinalIgnoreCase))return 6;
                    using(var reader=new BinaryReader(pipe,Encoding.UTF8,true))
                    using(var writer=new BinaryWriter(pipe,Encoding.UTF8,true)){
                        while(!owner.HasExited){
                            int code=reader.ReadByte();
                            if(code==0||code>7)return 0;
                            string op=new[]{"","HELLO","STATUS","HOME","DISCONNECT","IDLECLOSE","OPEN","CONNECT"}[code];
                            string result;
                            try{result=Dispatch(op);}catch(Exception x){result="ERR-"+x.GetType().Name;}
                            writer.Write(result); writer.Flush();
                        }
                    }
                }
            }
        }catch(IOException){return 0;}catch{return 7;}
        return 0;
    }
}
sealed class Bridge:IDisposable{
    NamedPipeServerStream pipe;BinaryReader r;BinaryWriter w;
    internal bool Connected{get{return pipe!=null&&pipe.IsConnected&&r!=null;}}
    public string Enable(){
        Dispose();
        string key=Guid.NewGuid().ToString("N");
        var acl=new PipeSecurity();
        acl.SetAccessRuleProtection(true,false);
        acl.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,PipeAccessRights.FullControl,AccessControlType.Allow));
        pipe=new NamedPipeServerStream("Ndcx-"+key,PipeDirection.InOut,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous,256,256,acl);
        var waiting=pipe.BeginWaitForConnection(null,null);
        try {
            var psi=new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName,"--vpn-control "+key){UseShellExecute=true,Verb="runas",WindowStyle=ProcessWindowStyle.Hidden};
            using(var proc=Process.Start(psi)){
                if(!waiting.AsyncWaitHandle.WaitOne(16000))throw new TimeoutException();
                pipe.EndWaitForConnection(waiting);
                uint child;if(!GetNamedPipeClientProcessId(pipe.SafePipeHandle,out child)||proc.Id!=child)throw new IOException();
            }
            r=new BinaryReader(pipe,Encoding.UTF8,true);w=new BinaryWriter(pipe,Encoding.UTF8,true);
            return Call(1);
        } catch{Dispose();throw;}
    }
    [DllImport("kernel32.dll")]static extern bool GetNamedPipeClientProcessId(Microsoft.Win32.SafeHandles.SafePipeHandle pipe,out uint pid);
    public string Call(int code){
        if(!Connected)throw new IOException("授权控制程序未连接");
        w.Write((byte)code);w.Flush();var reader=r;
        var job=Task.Run(()=>reader.ReadString());
        if(!job.Wait(18000)){Dispose();throw new TimeoutException("NoDrama 控件未响应");}
        return job.Result;
    }
    public void Dispose(){if(pipe!=null){try{pipe.Dispose();}catch(IOException){}pipe=null;}r=null;w=null;}
}
