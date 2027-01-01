using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using Forms=System.Windows.Forms;

static class DomesticSetting {
    internal static string Marker { get{return Store.FileAt("国内网络模式");}}
    public static bool Active { get{return File.Exists(Marker);}}
    public static void Set(bool value){
        Directory.CreateDirectory(Store.Home);
        if(value)File.WriteAllText(Marker,"国内网络模式已开启。恢复 VPN 请使用助手内的按钮。");
        else if(Active)File.Delete(Marker);
    }
}
partial class Assistant{
    bool domestic,switching,skipGuard,quitting,disconnected,initialized;
    volatile int generation;
    Forms.ToolStripMenuItem modeMenu,restartMenu;
    void BindModes(){
        B("Domestic").Click+=delegate{ToggleDomestic();};
        B("Restart").Click+=delegate{ManualRestart();};
        w.Loaded+=async delegate{
            if(initialized)return;
            initialized=true;
            SetupTray();
            timer.Start();
            if(LoadDomestic())return;
            if(!File.Exists(Store.FileAt("已暂停")))await Arm(false);
            else {Disable();Start();}
        };
    }
    bool LoadDomestic(){
        if(!DomesticSetting.Active)return false;
        domestic=true;rescue.Stop=true;
        ShowDomestic(!Store.Tun());
        Store.Note("助手已打开，保持国内网络模式");
        return true;
    }
    void MarkGuard(bool value){
        skipGuard=true;
        try{guard.IsChecked=value;}finally{skipGuard=false;}
    }
    void Controls(){
        bool locked=granting||switching||closed;
        guard.IsEnabled=!locked&&!domestic&&(!repairing||enabled);
        B("Check").IsEnabled=!locked&&!busy&&!repairing&&!domestic;
        B("Vpn").IsEnabled=!repairing&&!locked;
        auto.IsEnabled=!domestic&&!switching;
        string mode=domestic?"恢复 VPN":"切回国内网络";
        B("Domestic").Content=mode;
        B("Domestic").ToolTip=domestic?"恢复自动重连。已有 VPN 连接时先验证当前线路。":"停止检测与自动重连，并断开 NoDrama。此选择会保留到下次启动。";
        B("Restart").ToolTip=domestic?(disconnected?"NoDrama 已断开。":"再次尝试断开 NoDrama，保持自动重连暂停。"):"退出客户端并重新打开，连接当前节点。";
        B("Domestic").IsEnabled=!locked;
        B("Restart").Content=domestic?(disconnected?"VPN 已断开":"再次断开"):"重启 NoDrama";
        B("Restart").IsEnabled=!locked&&!repairing&&(domestic?!disconnected:enabled);
        if(modeMenu!=null){modeMenu.Text=mode;modeMenu.Enabled=!locked;}
        if(restartMenu!=null){restartMenu.Text=domestic?(disconnected?"VPN 已断开":"再次断开 NoDrama"):"重启 NoDrama";restartMenu.Enabled=B("Restart").IsEnabled;}
    }
    void ShowDomestic(bool verified){
        disconnected=verified;current="";items.Clear();miss=streak=0;Trend();
        MarkGuard(false);auto.IsChecked=false;
        Text("Stamp",DateTime.Now.ToString("HH:mm:ss"));
        Text("Clock","已暂停");Text("Line","国内网络模式");Text("History","暂停检测");Text("Score","不再发起检测");
        foreach(var n in new[]{"Dns","Tcp","Tls","Web"})Text(n,"—");
        Text("Headline",verified?"国内网络模式":"自动重连已暂停");
        Text("Advice",verified?"未检测到活动的 NoDrama 隧道。助手不会主动连接 VPN。":"尚未确认 NoDrama 已断开。要继续使用 VPN，请点“恢复 VPN”。要切回国内网络，请点“再次断开”。");
        Get<System.Windows.Shapes.Ellipse>("Dot").Fill=Paint(verified?"#92CCFF":"#FFCA73");
        SetGuard("国内网络模式","已暂停检测、换线和自动重启。下次打开仍会暂停，点击“恢复 VPN”即可继续。");
        Controls();
    }
    async void ToggleDomestic(){
        if(granting||closed||switching)return;
        if(domestic){await Arm(true);return;}
        await EnterDomestic();
    }
    async Task EnterDomestic(){
        if(closed||switching||granting)return;
        switching=true;domestic=true;enabled=false;rescue.Stop=true;
        generation++;
        policy.Reset();signal=new RetrySignal();nextRepair=DateTime.MinValue;rounds=0;
        MarkGuard(false);auto.IsChecked=false;Controls();
        bool persisted=true,verified=false;
        try{DomesticSetting.Set(true);}catch(Exception){persisted=false;}
        Store.Note("请求切回国内网络，取消检测、换线与后续重启");
        SetGuard("暂停中","正在取消当前操作，随后断开 NoDrama。");
        Text("Headline","正在切回国内网络");Text("Clock","正在断开");
        Text("Advice","已阻止后续自动重连，正在确认 VPN 已断开。");
        try{
            while(repairing&&!closed)await Task.Delay(100);
            if(closed)return;
            if(!rescue.Controller.Connected){
                if(!Store.Tun()&&System.Diagnostics.Process.GetProcessesByName("NoDramaVPN").Length==0)verified=true;
                else{
                    SetGuard("等待授权","自动重连已暂停。允许控制 NoDrama 后即可断开当前连接。");
                    if(await Task.Run(()=>rescue.Controller.Enable())!="READY")throw new InvalidOperationException();
                }
            }
            if(!verified)verified=await Task.Run(()=>rescue.GoDomestic());
        }catch(Exception e){Store.Note("保持暂停，未确认断开 "+e.GetType().Name);}
        finally{
            switching=false;
            if(!closed){
                ShowDomestic(verified);
                if(!persisted)SetGuard("本次暂停","未能保存模式，下次启动时请检查当前设置。");
                if(quitting)Quit();
            }
        }
    }
    async void ManualRestart(){
        if(Changing())return;
        if(domestic){await EnterDomestic();return;}
        if(!enabled)return;
        if(MessageBox.Show(w,"将断开 VPN 并重新打开 NoDrama，当前网络会短时中断。继续吗？","重启 NoDrama",MessageBoxButton.YesNo,MessageBoxImage.Question)!=MessageBoxResult.Yes)return;
        if(Changing()||domestic||!enabled)return;
        generation++;
        await Repair(Request.Restart);
    }
    bool Changing(){return closed||switching||granting||repairing;}
    async Task Arm(bool resume){
        if(Changing())return;
        granting=true;Controls();
        SetGuard("准备 VPN","控制 NoDrama 需要本次运行的 Windows 授权。");
        try{
            string version=await Task.Run(()=>NoDramaControl.VerifiedVersion());
            if(version==null)throw new InvalidOperationException(NoDramaControl.CompatibilityHint());
            bool attached=rescue.Controller.Connected;
            if(attached){
                try{attached=await Task.Run(()=>rescue.Controller.Call(1))=="READY";}catch(Exception){attached=false;}
            }
            if(!attached){
                var status=await Task.Run(()=>rescue.Controller.Enable());
                if(status!="READY")throw new InvalidOperationException(NoDramaControl.CompatibilityHint());
            }
            if(closed)return;
            if(File.Exists(Store.FileAt("已暂停")))File.Delete(Store.FileAt("已暂停"));
            if(resume)DomesticSetting.Set(false);
            domestic=false;rescue.Stop=false;enabled=true;MarkGuard(true);
            policy.Reset();signal=new RetrySignal();due=DateTime.Now;rounds=0;nextRepair=DateTime.MinValue;
            rescue.Detail="";
            Store.Note("NoDrama "+version+" 已验证，已启用无人值守重连，40 秒一次常规检测");
            SetGuard("已启用","每 40 秒检测一次。两次候选尝试均失败后，完整重启 NoDrama。");
        }catch(Exception ex){
            enabled=false;MarkGuard(false);rescue.Controller.Dispose();
            string why=ex is InvalidOperationException?ex.Message:"授权未完成。请重新启用以允许控制 NoDrama。";
            Store.Note(why);
            if(domestic)ShowDomestic(!Store.Tun());
            SetGuard(domestic?"仍保持暂停":"仅监测",why);
        }finally{granting=false;Controls();}
        if(closed)return;
        if(enabled&&resume){
            generation++;
            Text("Headline","正在恢复 VPN");Text("Advice","已连接时沿用当前线路，否则连接上次使用的节点。");Text("Line","NoDrama");
            await Repair(Request.Resume);
        }else if(!domestic)Start();
    }
    void Disable(){
        enabled=false;rescue.Stop=true;
        try{Directory.CreateDirectory(Store.Home);File.WriteAllText(Store.FileAt("已暂停"),"自动重连已暂停");}catch(IOException){}catch(UnauthorizedAccessException){}
        if(!repairing)rescue.Controller.Dispose();
        SetGuard("仅监测",repairing?"正在取消后续切换和重连。":"当前只检测连接。要断开 VPN 并停止检测，请点“切回国内网络”。");
        Store.Note("自动重连已暂停");Controls();
    }
}
