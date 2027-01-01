using System;
using System.IO;
using System.Threading;
using System.Linq;
using System.Diagnostics;
using System.Collections.Generic;
using System.Threading.Tasks;

class UnsupportedClientException:InvalidOperationException {}
enum Outcome { Pending,Recovered,Deferred,Failed,Cancelled }
enum Request { Automatic,Resume,Restart }
class Rescue {
    internal Bridge Controller=new Bridge();
    internal Pool Ratings=new Pool();
    internal Action<string> Progress=delegate{};
    internal Action<Reading> Sample=delegate{};
    internal volatile bool Stop=false;
    internal string Detail="";
    internal DateTime LastTry=DateTime.MinValue;
    public Rescue(){Ratings.Load();}
    protected virtual void Record(string s){Store.Note(s);}
    void Note(string s){Detail=s;Record(s);Progress(s);}
    protected virtual bool Network(){return Store.Lan();}
    protected virtual bool Tunnel(){return Store.Tun();}
    protected virtual bool Authorized(){return Controller.Connected;}
    protected virtual Profile Current(){return Profile.Read();}
    protected virtual void Select(int id,int original){Profile.Select(id,original);}
    protected virtual Reading Check(){return NetCheck.Probe(()=>Stop);}
    protected virtual string Dispatch(int op){return Controller.Call(op);}
    protected virtual void Sleep(int ms){Thread.Sleep(ms);}
    void CheckStop(bool domestic){if(Stop&&!domestic)throw new OperationCanceledException();}
    void Delay(int ms,bool domestic=false){
        for(int i=0;i<ms;i+=150){CheckStop(domestic);Sleep(Math.Min(150,ms-i));}
        CheckStop(domestic);
    }
    string Ask(int cmd,bool domestic=false){
        CheckStop(domestic);
        var s=Dispatch(cmd);
        if(s=="VERSION")throw new UnsupportedClientException();
        if(s.StartsWith("ERR-"))throw new InvalidOperationException(s);
        return s;
    }
    string View(bool domestic=false){
        string s=Ask(2,domestic);
        if(s=="WAIT"){Ask(3,domestic);Delay(600,domestic);s=Ask(2,domestic);}
        return s;
    }
    bool Disconnect(bool domestic=false){
        bool requested=false;
        for(int i=0;i<55;i++){
            string state=View(domestic);
            if((state=="DOWN"||state=="ERROR"||state=="CLOSED")&&!Tunnel())return true;
            if(state=="UP"&&(!requested||i%12==0)){
                Note(domestic?"正在断开 NoDrama，自动重连已暂停":"正在断开当前 VPN 连接");
                var reply=Ask(4,domestic);
                requested=reply=="STOPPING";
            }
            Delay(900,domestic);
        }
        return false;
    }
    internal bool GoDomestic(){
        Stop=true;
        try{
            if(!Authorized())return !Tunnel()&&Process.GetProcessesByName("NoDramaVPN").Length==0;
            bool ok=Disconnect(true);
            if(ok){Delay(900,true);ok=Disconnect(true);}
            Record(ok?"国内网络模式，NoDrama 已断开，不再检测或重连":"国内网络模式，未确认 VPN 已断开，保持暂停");
            return ok;
        }catch(Exception e){Record("断开未确认，保持暂停 "+e.GetType().Name);return false;}
    }
    bool Join(){
        if(!Network())return false;
        string s=View();
        if(s=="CLOSED"){
            Note("正在重新打开 NoDrama");
            if(Ask(6)!="STARTING")return false;
        }
        int tries=0;var since=Stopwatch.StartNew();
        for(int step=0;step<70&&since.Elapsed.TotalSeconds<105;step++){
            Delay(1500);
            if(!Network())return false;
            s=View();
            if(s=="UP"&&Tunnel()){Delay(1650);return Tunnel();}
            if(s=="DOWN"&&(tries==0||(tries==1&&since.Elapsed.TotalSeconds>28))){
                Note("正在连接，等待 VPN 路由就绪");
                string ret=Ask(7);++tries;
                if(ret=="CONNECTING")Delay(2400);
            }
            if(s=="ERROR"&&since.Elapsed.TotalSeconds>10)return false;
            if(s=="DOWN"&&tries==2&&since.Elapsed.TotalSeconds>46)return false;
            if(s=="CLOSED"&&since.Elapsed.TotalSeconds>15)return false;
        }
        return false;
    }
    bool CloseIdle(bool full){
        int attempts=full?17:9;
        Delay(1300);
        for(int i=0;i<attempts;i++){
            var state=Ask(5);
            if(state=="CLOSED"){
                Delay(650);
                if(Ask(2)=="CLOSED"){Note("已确认 NoDrama 客户端退出");return true;}
            }
            if(i==0)Note("等待 NoDrama 释放隧道与后台进程");
            if(state=="UP"||state=="BUSY")return false;
            Delay(1250);
        }
        return false;
    }
    bool Move(int id,int original,bool full) {
        if(!Disconnect()){Note("未能确认断开，不强制终止活动连接");return false;}
        var before=Current();
        if(full||id!=before.Id||Ask(2)=="ERROR"){
            Note(full?"正在完整重启 NoDrama":"正在退出 NoDrama 以切换节点");
            if(!CloseIdle(full)){Note("未确认退出，本次未能更换节点");return false;}
            CheckStop(false);
            if(id!=before.Id){
                try{Select(id,original);}
                catch(Exception e){Note("无法保存目标节点（"+e.GetType().Name+"），保留原设置");}
            }
        }
        return Join();
    }
    Outcome Verify(){
        Note("正在验证恢复情况，需要连续两次正常响应");
        int good=0;
        for(int i=0;i<4;i++){
            if(i>0)Delay(4800);
            CheckStop(false);
            Reading r=Check();
            CheckStop(false);
            var id=Current().Id;
            Sample(r);Ratings.Observe(id,r);
            Record("恢复复测 "+(i+1)+"    "+r.Line+"    "+(r.Ok?Reading.Duration(r.Total):r.Stage+" "+r.Reason));
            if(r.LocalError||r.ProtectedStatus||!Network()){Note("服务响应、本机网络或检测受限，暂缓切换");return Outcome.Deferred;}
            if(r.Ok)++good;else good=0;
            if(good==2){
                Ratings.Accept(id);
                Note("已恢复  ·  "+r.Line+"，连续两次正常响应");
                return Outcome.Recovered;
            }
            if(!r.Tunnel||i==2&&good==0)break;
        }
        return Outcome.Failed;
    }
    Outcome Attempt(int desired,int original,bool restart,bool resume){
        if(!Network())return Outcome.Deferred;
        CheckStop(false);
        bool connected=resume?Join():Move(desired,original,restart);
        CheckStop(false);
        if(!Network())return Outcome.Deferred;
        int actual=Current().Id;
        Note((connected?"隧道已建立":"连接尚未恢复")+"，目标 "+desired+"，实际选中 "+actual);
        if(connected){
            var result=Verify();
            if(result!=Outcome.Failed)return result;
            if(actual>0)Ratings.Reject(actual);
        }else if(actual==desired&&actual>0)Ratings.Reject(actual);
        return Outcome.Failed;
    }
    public Outcome Recover(Request request){
        LastTry=DateTime.UtcNow;
        if(!Network()||Stop){Note("已暂停或本机网络未就绪");return Outcome.Deferred;}
        if(!Authorized()){Note("控制程序尚未连接");return Outcome.Deferred;}
        var p=Current();int original=p.Id;
        bool gaveUp=false;
        try{
            if(request==Request.Resume&&Tunnel()&&Ask(2)=="UP"){
                Note("NoDrama 已连接，沿用当前线路进行验证");
                return Verify();
            }
            if(request==Request.Automatic){
                var choices=Ratings.Order(p).Take(2).ToArray();
                Ratings.Reject(original);
                Note("确认连接异常，原节点 "+original+"，候选 "+string.Join(" / ",choices));
                for(int i=0;i<choices.Length;i++){
                    Note("尝试第 "+(i+1)+" 个候选节点 "+choices[i]);
                    var result=Attempt(choices[i],original,false,false);
                    if(result!=Outcome.Failed)return result;
                    Delay(2000);
                }
                Note("候选节点未能恢复，完整重启 NoDrama 后回试原节点 "+original);
            }else if(request==Request.Resume){
                Note("恢复 VPN，优先使用上次的节点");
            }else Note("用户请求完整重启 NoDrama");
            var last=Attempt(original,original,request!=Request.Resume,request==Request.Resume);
            if(last==Outcome.Failed){gaveUp=true;Note("本轮未能确认恢复，将延时重试");}
            return last;
        }catch(UnsupportedClientException){
            Stop=true;
            Note(NoDramaControl.CompatibilityHint());
            throw;
        }catch(OperationCanceledException){Record("已取消剩余的自动重连步骤");return Outcome.Cancelled;}
        catch(Exception e){gaveUp=true;Note("恢复中断（"+e.GetType().Name+"），稍后再试");return Outcome.Failed;}
        finally{
            // A cancellation always takes precedence, including after an in-flight close.
            if(gaveUp&&!Stop&&Authorized()&&Network()){
                try{
                    var state=Ask(2);
                    if(state=="CLOSED"||state=="DOWN"){
                        if(state=="CLOSED"&&original>0&&Current().Id!=original){
                            CheckStop(false);
                            try{Select(original,original);}catch(Exception){Record("未能恢复原节点设置");}
                        }
                        Note("客户端处于离线状态，尝试恢复连接");
                        if(Join())Record("连接已建立，等待常规复测");
                    }
                }catch(OperationCanceledException){}catch(Exception){Record("最后的连接检查未完成");}
            }
        }
    }
}

class RetrySignal{
    int prev,changes;
    DateTime first;
    public bool Check(Reading r,DateTime now){
        if(r.Latest<=0||!r.Ok||r.NetRetries<1){prev=changes=0;return false;}
        if(r.Latest==prev)return false;
        if(changes==0)first=now;
        prev=r.Latest;changes++;
        return r.NetRetries>=3&&changes>=3&&(now-first).TotalSeconds>=55;
    }
}
