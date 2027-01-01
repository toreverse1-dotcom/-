using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Reflection;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Markup;
using System.Windows.Threading;
using System.Windows.Media.Imaging;
using Forms=System.Windows.Forms;
using System.Threading;
[assembly:AssemblyTitle("Codex 连接助手")]
[assembly:AssemblyDescription("NoDrama 自动重连与连接检测")]
[assembly:AssemblyVersion("2.1.1.0")]

partial class Assistant {
    Window w;
    T Get<T>(string key) where T:class {return (T)w.FindName(key);}
    void Text(string key,string value){Get<TextBlock>(key).Text=value;}
    Button B(string name){return Get<Button>(name);}
    static Brush Paint(string hex){return (Brush)new BrushConverter().ConvertFromString(hex);}
    List<int> items=new List<int>();
    DispatcherTimer timer=new DispatcherTimer();
    DateTime due=DateTime.MinValue;
    string current="";
    int streak=0,miss=0;
    bool busy=false,closed=false;
    CheckBox auto;
    CheckBox guard;
    Forms.NotifyIcon tray;
    readonly Rescue rescue=new Rescue();
    Policy policy=new Policy();
    RetrySignal signal=new RetrySignal();
    bool enabled=false,granting=false,repairing=false;
    DateTime nextRepair=DateTime.MinValue;
    int rounds=0;
    public Assistant(){
        using(var f=Assembly.GetExecutingAssembly().GetManifestResourceStream("layout.xaml"))w=(Window)XamlReader.Load(f);
        auto=Get<CheckBox>("Auto");
        auto.Checked+=delegate{streak=0;due=DateTime.Now;};
        B("Check").Click+=delegate{Start();};
        B("Vpn").Click+=delegate{Launch(false);};
        B("Codex").Click+=delegate{auto.IsChecked=false;Launch(true);};
        B("Switch").Click+=delegate{Switch();};
        guard=Get<CheckBox>("Guard");
        rescue.Sample=reading=>w.Dispatcher.InvokeAsync(()=>{if(!closed&&!domestic)Display(reading);});
        rescue.Progress=message=>w.Dispatcher.InvokeAsync(()=>{if(!closed&&!domestic)Text("GuardNote",message);});
        guard.Checked+=async delegate{if(!skipGuard)await Arm(false);};
        guard.Unchecked+=delegate{if(!skipGuard)Disable();};
        B("Logs").Click+=delegate{OpenLog();};
        B("Quit").Click+=delegate{Quit();};
        timer.Interval=TimeSpan.FromMilliseconds(500);
        timer.Tick+=delegate{
            if(busy||granting||repairing||domestic||switching)return;
            int secs=(int)Math.Ceiling((due-DateTime.Now).TotalSeconds);
            if(secs<=0)Start();else Text("Clock",secs+" 秒后复测");
        };
        BindModes();
        w.Closing+=delegate(object sender,System.ComponentModel.CancelEventArgs e){
            if(!closed&&tray!=null){ e.Cancel=true; w.Hide(); }
        };
        w.Closed+=delegate{closed=true;timer.Stop();if(tray!=null)tray.Dispose();rescue.Controller.Dispose();};
        w.StateChanged+=delegate{if(w.WindowState==WindowState.Minimized&&tray!=null)w.Hide();};
        if(SystemParameters.WorkArea.Height<784){
            double ratio=Math.Max(.55,(SystemParameters.WorkArea.Height-55)/734);
            Get<Border>("Shell").LayoutTransform=new ScaleTransform(ratio,ratio);
            w.Width=590*ratio+16;
        }
        Mode();Trend();
    }
    void ShowMain(){
        if(closed)return;
        w.Show();w.WindowState=WindowState.Normal;w.Activate();
    }
    void SetupTray(){
        try{
            var menu=new Forms.ContextMenuStrip();
            menu.Items.Add("显示连接助手",null,delegate{ShowMain();});
            modeMenu=(Forms.ToolStripMenuItem)menu.Items.Add("切回国内网络",null,delegate{ToggleDomestic();});
            restartMenu=(Forms.ToolStripMenuItem)menu.Items.Add("重启 NoDrama",null,delegate{ManualRestart();});
            menu.Items.Add("打开连接记录",null,delegate{OpenLog();});
            menu.Items.Add("退出并停止监测",null,delegate{Quit();});
            tray=new Forms.NotifyIcon();
            tray.Icon=System.Drawing.Icon.ExtractAssociatedIcon(Process.GetCurrentProcess().MainModule.FileName);
            tray.ContextMenuStrip=menu;
            tray.Text="Codex 连接助手";
            tray.DoubleClick+=delegate{ShowMain();};
            tray.Visible=true;
        }catch(Exception){if(tray!=null)tray.Dispose();tray=null;}
    }
    void OpenLog(){
        try{Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"notepad.exe"),"\""+Store.Events+"\""){UseShellExecute=false});}catch(Exception){Text("GuardNote","记录保存在 "+Store.Events);}
    }
    void Quit(){
        if(repairing||switching){quitting=true;rescue.Stop=true;Text("GuardNote","正在取消后续操作，完成后会退出。");return;}
        closed=true;Store.Note("用户退出，监测停止");w.Close();
    }
    void SetGuard(string state,string info){
        Text("GuardState",state);Text("GuardNote",info);
        if(tray!=null)tray.Text="Codex 连接助手 · "+state;
    }
    void Launch(bool codex){
        try{
            if(codex){
                Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"explorer.exe"),@"shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!App"){UseShellExecute=true});
            }else{
                string app=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory),"NoDramaVPN.lnk");
                if(!File.Exists(app))app=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),@"NoDramaVPN\NoDramaVPN.exe");
                Process.Start(new ProcessStartInfo(app){UseShellExecute=true});
            }
        }catch(Exception){MessageBox.Show(w,"未能启动应用。请使用原来的桌面或开始菜单快捷方式。","启动提示");}
    }
    void Mode(){
        int m=Catalog.Mode();
        B("Switch").IsEnabled=m>=0;
        B("Switch").Content=m==1?"恢复在线刷新":"使用本地列表";
        Text("Mode",m==1?"模型列表  ·  本地副本":m==0?"模型列表  ·  在线刷新":"模型列表  ·  其他配置");
        Text("ModeHint",m==1?"减少列表刷新等待。查看新模型时请恢复在线刷新。":m==0?"列表反复超时时，可改用本机上次保存的列表。":"无法安全修改当前配置，已停用切换。");
    }
    async void Switch(){
        bool on=Catalog.Mode()==0;
        string q=on?"改用 Codex 在本机缓存的模型列表？\n\n新模型不会自动出现。生成回答仍需联网。":"恢复 Codex 在线刷新模型列表？\n\n网络慢时，刷新模型列表可能再次超时。";
        if(MessageBox.Show(w,q+"\n\n将备份配置，只更改模型列表来源。重启 Codex 后生效。","切换模型列表",MessageBoxButton.YesNo,MessageBoxImage.Question)!=MessageBoxResult.Yes)return;
        B("Switch").IsEnabled=false;
        try{
            await Task.Run(()=>Catalog.Change(on));
            if(!closed)MessageBox.Show(w,"已保存。等手头任务结束后，完全退出并重新打开 Codex。","切换完成");
        }catch(Exception e){if(!closed)MessageBox.Show(w,e.Message,"操作未完成");}
        if(!closed)Mode();
    }
    void Trend(){
        var t=Get<StackPanel>("Trend");t.Children.Clear();
        for(int i=0;i<10;i++){
            int k=i<items.Count?items[i]:-1;
            string c=k<0?"#365B66":k==0?"#FD9A8A":k==1?"#FFCA73":"#68E1B7";
            t.Children.Add(new Border{Background=Paint(c),CornerRadius=new CornerRadius(2),Width=18,Height=9,Margin=new Thickness(0,0,4,0),ToolTip=k<0?"暂无数据":k==0?"请求失败":k==1?"响应超过 6 秒":"6 秒内响应"});
        }
        Text("Score",items.Count==0?"等待网页测试":"近 "+items.Count+" 次   ·   正常响应 "+items.Count(z=>z>0)+" 次");
    }
    bool Display(Reading r){
        if(current!=r.Token){items.Clear();streak=miss=0;current=r.Token;}
        bool fast=r.Ok&&r.Total<=6000;
        if(r.Tunnel){
            if(items.Count>=10)items.RemoveAt(0);
            items.Add(!r.Ok?0:fast?2:1);
        }
        streak=fast?streak+1:0;miss=r.Tunnel&&!r.Ok?miss+1:0;
        Trend();
        Text("Line",r.Line);Text("Stamp",DateTime.Now.ToString("HH:mm:ss"));
        Text("Dns",Reading.Duration(r.Dns));Text("Tcp",Reading.Duration(r.Tcp));Text("Tls",Reading.Duration(r.Tls));Text("Web",Reading.Duration(r.Web));
        Text("History",r.Log);
        string head,advice,color;
        if(!r.Tunnel){head="等待 NoDrama 连接";advice=enabled?"正在确认底层网络和 VPN 路由。连续失败后会自动恢复。":r.Reason;color="#FFCA73";}
        else if(!r.Ok){
            head=miss>1?"连续 "+miss+" 次未通过":r.Stage+"未通过";
            advice=r.Reason+(enabled?(r.ProtectedStatus?" 已暂停本轮切换。":" 正在复测，达到条件后自动重连。"):miss>1?" 先保存未发送的文字。若没有任务运行，可重连 NoDrama 后复测。":" 稍后自动再试一次，先别重复提交任务。");
            color="#FD9A8A";
        }else if(!fast){
            head="响应偏慢  ·  "+Reading.Duration(r.Total);
            advice="网页有响应，但本次超过 6 秒。先观察下一次结果。若正在生成，请避免来回切线。";
            color="#FFCA73";
        }else if(r.Retry>0){
            head="网页可达，近期有重试";advice="本次用时 "+Reading.Duration(r.Total)+"。若 Codex 仍在重连，先等现有会话恢复，避免重复提交。";color="#FFCA73";
        }else{
            head="网页可达  ·  "+Reading.Duration(r.Total);
            advice=streak<2?"首次网页检测通过。下一次将继续验证。":"已连续 "+streak+" 次在 6 秒内收到正常响应。"+(r.Models>0?"若仍有列表错误，可检查下方设置。":"可以打开 Codex。");
            color="#68E1B7";
        }
        Text("Headline",head);Text("Advice",advice);
        Get<System.Windows.Shapes.Ellipse>("Dot").Fill=Paint(color);
        
        return streak>=2;
    }
    async Task Repair(Request request){
        if(repairing||!enabled||closed||domestic||switching)return;
        repairing=true;Controls();B("Check").IsEnabled=false;Text("Clock","正在恢复");
        B("Vpn").IsEnabled=false;
        SetGuard("正在重连","检查客户端状态");
        try{
            var outcome=await Task.Run(()=>rescue.Recover(request));
            if(closed||domestic||!enabled||outcome==Outcome.Cancelled)return;
            rounds=outcome==Outcome.Failed?rounds+1:0;
            var wait=outcome==Outcome.Failed?Policy.Backoff(rounds):120;
            nextRepair=DateTime.UtcNow.AddSeconds(wait);
            policy.Reset();signal=new RetrySignal();
            due=DateTime.Now.AddSeconds(outcome==Outcome.Recovered?40:20);
            if(enabled){
                if(outcome==Outcome.Recovered){
                    SetGuard("恢复成功",rescue.Detail);
                    if(auto.IsChecked==true&&streak>=2){auto.IsChecked=false;Launch(true);}
                }else SetGuard("等待复测",rescue.Detail+"。至少 "+wait+" 秒后才会再次尝试。");
            }
        }catch(UnsupportedClientException){
            if(domestic||closed)return;
            enabled=false;rescue.Stop=true;MarkGuard(false);
            rescue.Controller.Dispose();
            SetGuard("仅监测",rescue.Detail);
            due=DateTime.Now.AddSeconds(40);
        }catch(Exception e){
            Store.Note("重连出错 "+e.GetType().Name);
            SetGuard("等待复测","重连未完成，两分钟后重试。");
            nextRepair=DateTime.UtcNow.AddMinutes(2);due=DateTime.Now.AddSeconds(20);
        }finally{
            repairing=false;Controls();
            if(!domestic&&!switching){
                if(!enabled){if(rescue.Controller.Connected)Disable();}
                else if(!rescue.Controller.Connected){guard.IsChecked=false;SetGuard("仅监测","控制进程已退出，请重新勾选自动重连。");}
            }
            if(quitting&&!switching)Quit();
        }
    }
    async void Start(){
        if(busy||closed||granting||repairing||domestic||switching)return;
        int seq=generation;
        busy=true;B("Check").IsEnabled=false;Text("Clock","正在检测…");
        var started=DateTime.Now;
        try{
            var r=await Task.Run(()=>NetCheck.Probe(()=>seq!=generation));
            if(closed||domestic||seq!=generation)return;
            if(Display(r)&&auto.IsChecked==true){auto.IsChecked=false;Launch(true);}
            due=started.AddSeconds(40);
            if(due<DateTime.Now.AddSeconds(5))due=DateTime.Now.AddSeconds(5);
            if(auto.IsChecked==true&&streak==1)due=DateTime.Now.AddSeconds(8);
            bool lan=Store.Lan();
            var p=Profile.Read();
            rescue.Ratings.Observe(p.Id,r);
            Store.Note((r.Tunnel?r.Line+"  节点 "+p.Id:"无完整隧道")+"   "+(r.Ok?"正常 "+Reading.Duration(r.Total):r.Reason)+"   "+r.Log);
            if(!enabled||granting)return;
            var now=DateTime.UtcNow;
            var move=policy.Observe(r,lan);
            bool retry=signal.Check(r,now)&&now>rescue.LastTry.AddMinutes(15)&&lan;
            if(move==Next.Wait){
                SetGuard("等待复测",!lan?"本机没有可用的网络网关。网络恢复前不会循环重启 VPN。":"已收到服务端响应或遇到本机错误。本轮保留现有线路。");
                if(!lan)due=DateTime.Now.AddSeconds(15);
            }else if(move==Next.Recheck){
                due=DateTime.Now.AddSeconds(7);
                SetGuard("正在确认","连续 "+policy.Fail+" 次连接失败，7 秒后加测。连续 3 次失败才启动恢复。");
            }else if(move==Next.Repair||retry){
                if(now>=nextRepair){
                    if(retry)Store.Note("网页正常，但连续三轮出现新的 Codex 网络重试");
                    await Repair(Request.Automatic);
                }else{
                    SetGuard("防止频繁切换","仍在检测。约 "+Math.Ceiling((nextRepair-now).TotalSeconds)+" 秒后允许再次重连。");
                    due=DateTime.Now.AddSeconds(20);
                }
            }else{
                if(policy.Good>=2)rounds=0;
                SetGuard("监测中",rescue.Detail.StartsWith("已恢复")?rescue.Detail:"每 40 秒检测一次。仅在连续失败时切换节点，使用最近的成功率和响应时间排序。");
            }
        }catch(Exception ex){Store.Note("检测异常 "+ex.GetType().Name);if(!closed&&!domestic&&seq==generation){Text("Headline","本次检测未完成");Text("Advice","20 秒后自动复测。");due=DateTime.Now.AddSeconds(20);streak=0;}}
        finally{busy=false;if(!closed)Controls();}
    }
    void Preview(string name,int mode){
        var r=new Reading{Tunnel=true,Ok=true,Line="新加坡 - 新加坡 2   /   Shadow",Token="demo"+mode,Dns=15,Tcp=670,Tls=1071,Web=2470,Total=4226,Log="回答重试 0 次     ·     模型列表报错 14 次",Models=14};
        if(Display(r)||!Display(r))throw new Exception("Streak");
        if(mode==1){r.Ok=false;r.Stage="TLS 握手";r.Reason="TLS 握手超时。";r.Tls=r.Web=-1;Display(r);Display(r);}
        if(mode==2){if(Display(new Reading{Reason="请先连接 NoDrama。连接后会自动复测。"})||items.Count!=0)throw new Exception("Reset");}
        Text("Clock","40 秒后复测");Text("GuardState","监测中");Text("GuardNote","已恢复  ·  新加坡 - 新加坡 2   /   Shadow，连续两次正常响应");
        enabled=true;MarkGuard(true);Controls();
        if(mode==3){domestic=true;enabled=false;ShowDomestic(true);}
        if(mode==4){domestic=true;enabled=false;ShowDomestic(false);}
        if(!B("Domestic").ToolTip.ToString().StartsWith(domestic?"恢复自动重连":"停止检测") ||
           !B("Restart").ToolTip.ToString().StartsWith(domestic?(disconnected?"NoDrama 已断开":"再次尝试断开"):"退出客户端"))
            throw new Exception("Network action hint mismatch");
        var main=Get<Border>("Shell");main.Measure(new Size(584,Double.PositiveInfinity));main.Arrange(new Rect(0,0,584,main.DesiredSize.Height));main.UpdateLayout();
        var b=new RenderTargetBitmap((int)main.ActualWidth,(int)Math.Ceiling(main.ActualHeight),96,96,PixelFormats.Pbgra32);b.Render(main);
        var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(b));using(var fs=File.Create(name))png.Save(fs);
    }
    [STAThread] public static int Main(string[] args){
        try{
            if(args.Length==2&&args[0]=="--vpn-control"){
                int result=1;
                var worker=new Thread(new ThreadStart(delegate{result=NoDramaControl.Run(args[1]);}));
                worker.SetApartmentState(ApartmentState.MTA);worker.Start();worker.Join();return result;
            }
#if PREVIEW
            if(args.Length==1 && args[0]=="--preview"){
                DomesticSetting.Set(true);
                var qa=new Assistant();
                if(!qa.LoadDomestic()||qa.enabled||qa.guard.IsEnabled||qa.B("Check").IsEnabled||!qa.rescue.Stop||qa.B("Domestic").Content.ToString()!="恢复 VPN")throw new Exception("domestic mode should survive relaunch");
                DomesticSetting.Set(false);
                if(new Assistant().LoadDomestic())throw new Exception("resume should remove persistent pause");
                for(int i=0;i<5;i++)new Assistant().Preview("preview"+i+".png",i);
                return 0;
            }
#endif
            if(args.Length==1&&args[0]=="--show"){
                try{using(var ev=EventWaitHandle.OpenExisting(@"Local\NoDramaCodex_Show_2"))ev.Set();}catch{}
                return 0;
            }
            bool acquired;
            using(var single=new Mutex(true,@"Local\NoDramaCodex_App_2",out acquired)){
            if(!acquired){
                try{using(var ev=EventWaitHandle.OpenExisting(@"Local\NoDramaCodex_Show_2"))ev.Set();}catch{}
                return 0;
            }
            var a=new Assistant();
            using(var ev=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\NoDramaCodex_Show_2")){
                var reg=ThreadPool.RegisterWaitForSingleObject(ev,delegate(object o,bool timed){a.w.Dispatcher.InvokeAsync(()=>a.ShowMain());},null,-1,false);
                new Application().Run(a.w);reg.Unregister(null);
            }
            return 0;}
        } catch(Exception ex){
#if PREVIEW
            if(args.Length>0){File.WriteAllText("gui-error.txt",ex.ToString());return 1;}
#endif
            MessageBox.Show("窗口未能打开。"+ex.GetBaseException().Message,"Codex 连接助手");
            return 1;
        }
    }
}


