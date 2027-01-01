using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
class FakeRescue:Rescue {
    public FakeRescue(){Ratings=new Pool();}
    internal int id=380,delayClose,closeCount,startCount,connected,down,probes,closeChecks,pauseAt=-1,rejectUntil;
    internal bool wrongBuild=false,mismatch=false,deny=false,net=true;
    internal string state="UP";
    internal List<int> Targets=new List<int>();
    internal List<string> Notes=new List<string>();
    internal List<int> Ops=new List<int>();
    protected override bool Network(){return net;}
    protected override bool Tunnel(){return state=="UP";}
    protected override bool Authorized(){return true;}
    protected override void Record(string s){Notes.Add(s);}
    protected override void Sleep(int ms){}
    protected override Profile Current(){return new Profile{Id=id,Recent=new[]{380,526,444}};}
    protected override void Select(int n,int original){
        if(state!="CLOSED")throw new Exception("client not closed");
        Targets.Add(n);if(!mismatch)id=n;
    }
    protected override string Dispatch(int op){
        Ops.Add(op);
        if(wrongBuild)return "VERSION";
        if(op==4&&state=="UP"){down++;state="DOWN";return "STOPPING";}
        if(op==5){
            closeChecks++;
            if(delayClose>0){delayClose--;return "DOWN";}
            if(deny)return "DRAINING";
            if(state!="DOWN" && state!="CLOSED")throw new Exception("closing active client");
            closeCount++;state="CLOSED";return "CLOSED";
        }
        if(op==6){
            if(state!="CLOSED")throw new Exception("duplicate start");
            startCount++;state="DOWN";return "STARTING";
        }
        if(op==7){connected++;state="UP";return "CONNECTING";}
        return state;
    }
    protected override Reading Check(){
        probes++;
        if(probes==pauseAt)Stop=true;
        return new Reading{Tunnel=true,Ok=connected>rejectUntil,Line="test",Total=50};
    }
}
static class Faults {
    static void Check(bool ok,string name){
        if(!ok){Console.WriteLine("FAILED "+name);Environment.Exit(1);}
        Console.WriteLine("OK "+name);
    }
    internal static void Run(){
        var x=new FakeRescue();
        x.rejectUntil=-1;
        Check(x.Recover(Request.Resume)==Outcome.Recovered&&x.down==0&&x.startCount==0&&x.connected==0&&x.probes==2&&x.Ops.SequenceEqual(new[]{2}),"resume on an already connected VPN is read-only");
        x=new FakeRescue{wrongBuild=true};
        bool rejected=false;
        try{x.Recover(Request.Resume);}catch(UnsupportedClientException){rejected=true;}
        Check(rejected&&x.Stop&&x.Ops.SequenceEqual(new[]{2})&&x.probes==0,"stop on a controller version change without reconnecting");
        x=new FakeRescue();
        Check(x.GoDomestic()&&x.Stop&&x.down==1&&x.state=="DOWN"&&x.connected==0,"local disconnect without reconnect");
        Check(x.Recover(Request.Automatic)==Outcome.Deferred&&x.startCount==0&&x.connected==0,"stay local");
        x.Stop=false;
        Check(x.Recover(Request.Resume)==Outcome.Recovered&&x.id==380&&x.connected==1&&x.probes==2&&x.startCount==0,"resume uses prior node");
        x=new FakeRescue{state="CLOSED"};
        Check(x.GoDomestic()&&x.startCount==0,"local when VPN already quit");
        x.Stop=false;
        Check(x.Recover(Request.Resume)==Outcome.Recovered&&x.startCount==1&&x.connected==1,"resume if closed");
        x=new FakeRescue{delayClose=3};
        Check(x.Recover(Request.Restart)==Outcome.Recovered&&x.closeChecks==4&&x.startCount==1&&x.id==380,"retry idle close before reopening");
        x=new FakeRescue{rejectUntil=2};
        Check(x.Recover(Request.Automatic)==Outcome.Recovered&&x.closeCount==3&&x.startCount==3&&x.Targets.SequenceEqual(new[]{526,444,380})&&x.probes==8,"two candidate failures trigger verified restart on original node");
        x=new FakeRescue{rejectUntil=10};
        Check(x.Recover(Request.Automatic)==Outcome.Failed&&x.closeCount==3&&x.startCount==3&&x.probes==9,"bounded restart if all fail");
        x=new FakeRescue{delayClose=18};
        Check(x.Recover(Request.Automatic)==Outcome.Recovered&&x.closeChecks==19&&x.startCount==1&&x.id==380&&x.Targets.Count==0,"full restart after two unavailable candidates even without node change");
        x=new FakeRescue{deny=true};
        Check(x.Recover(Request.Automatic)==Outcome.Failed&&x.startCount==0&&x.Targets.Count==0&&x.Ratings.Get(526).N==0,"blocked exit does not penalize untried node");
        x=new FakeRescue{pauseAt=1};
        Check(x.Recover(Request.Automatic)==Outcome.Cancelled&&x.connected==1&&x.GoDomestic()&&x.state=="DOWN"&&x.startCount==1,"switch to local while testing");
        x=new FakeRescue(); x.Progress=m=>{if(m.Contains("已确认 NoDrama 客户端退出"))x.Stop=true;};
        Check(x.Recover(Request.Automatic)==Outcome.Cancelled&&x.state=="CLOSED"&&x.startCount==0&&x.connected==0,"cancel between exit and restart");
        x=new FakeRescue();x.Progress=m=>{if(m.Contains("等待 VPN 路由就绪"))x.Stop=true;};
        Check(x.Recover(Request.Restart)==Outcome.Cancelled&&x.state=="DOWN"&&x.connected==0,"cancel before connect suppresses fallback");
        x=new FakeRescue{net=false};
        Check(x.Recover(Request.Automatic)==Outcome.Deferred&&x.Ops.Count==0,"offline skip");
        x=new FakeRescue{mismatch=true,rejectUntil=2};
        Check(x.Recover(Request.Automatic)==Outcome.Recovered&&x.Ratings.Get(526).N==0&&x.Ratings.Get(444).N==0,"rate actual node only");
    }
}

