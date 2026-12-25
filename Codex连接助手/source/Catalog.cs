using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using System.Diagnostics;

static class Catalog {
    public static readonly string Home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".codex");
    static readonly string Config=Path.Combine(Home,"config.toml");
    static readonly string Cached=Path.Combine(Home,"models_cache.json");
    static readonly string Snapshot=Path.Combine(Home,"connection-catalog.json");
    static readonly UTF8Encoding Utf=new UTF8Encoding(false,true);
    static readonly Regex Directive=new Regex(@"(?m)^[ \t]*model_catalog_json[ \t]*=[ \t]*[""']([^""']+)[""'][ \t]*\r?$");
    static readonly Regex Model=new Regex(@"(?m)^[ \t]*model[ \t]*=[ \t]*[""']([^""']+)[""']");
    static string Current(){return Utf.GetString(File.ReadAllBytes(Config));}
    static int Status(string s) {
        var m=Directive.Match(s);
        if(m.Success && m.Groups[1].Value.Replace('/','\\')==Snapshot && m.Index<=(s.IndexOf('[')<0?s.Length:s.IndexOf('[')))return 1;
        return Regex.IsMatch(s,@"(?m)^\s*(model_catalog_json|model_provider)\s*=")?-1:0;
    }
    public static int Mode(){
        try{return Status(Current());}catch(Exception){return -1;}
    }
    static void Require(bool ok,string message){if(!ok)throw new InvalidOperationException(message);}
    static string MakeSnapshot(string settings) {
        var model=Model.Match(settings);
        Require(model.Success,"未能识别当前模型，已保留原配置。");
        var j=new JavaScriptSerializer(){MaxJsonLength=12000000};
        var payload=j.Deserialize<Dictionary<string,object>>(File.ReadAllText(Cached,Utf));
        var models=payload["models"] as System.Collections.ArrayList;
        Require(models!=null && models.Count>0 && models.Cast<Dictionary<string,object>>().Any(m=>(string)m["slug"]==model.Groups[1].Value),"本地列表没有包含当前模型。请先联网更新列表。");
        var path=Path.Combine(Home,"connection-test-"+Guid.NewGuid().ToString("N")+".json");
        var content=j.Serialize(new {models=models});
        File.WriteAllText(path,content,Utf);
        try{
            string exe=null;
            foreach(var proc in Process.GetProcessesByName("codex")){
                try {
                    var name=proc.MainModule.FileName;
                    if(name.StartsWith(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"WindowsApps","OpenAI.Codex_"),StringComparison.OrdinalIgnoreCase) && name.EndsWith(@"\app\resources\codex.exe",StringComparison.OrdinalIgnoreCase)){
                        exe=name;break;
                    }
                }catch(System.ComponentModel.Win32Exception){}catch(InvalidOperationException){}
                finally{proc.Dispose();}
            }
            Require(exe!=null,"请先打开 Codex 桌面应用，再启用本地列表。");
            var info=new ProcessStartInfo(exe,"debug models -c \"model_catalog_json=\\\""+path.Replace('\\','/')+"\\\"\"");
            info.UseShellExecute=false;info.CreateNoWindow=true;info.RedirectStandardOutput=true;info.RedirectStandardError=true;
            info.StandardOutputEncoding=Encoding.UTF8;
            using(var p=Process.Start(info)){
                var result=p.StandardOutput.ReadToEndAsync();
                var errors=p.StandardError.ReadToEndAsync();
                if(!p.WaitForExit(9000)){p.Kill();throw new Exception("校验超时，未修改配置。");}
                Require(p.ExitCode==0 && errors.Result.Length<50000,"当前客户端未能读取本地列表，已保留原配置。");
                var check=j.Deserialize<Dictionary<string,object>>(result.Result)["models"] as System.Collections.ArrayList;
                Require(check!=null && check.Cast<Dictionary<string,object>>().Select(v=>(string)v["slug"]).SequenceEqual(models.Cast<Dictionary<string,object>>().Select(v=>(string)v["slug"])),"模型校验不一致，未修改配置。");
            }
            return content;
        } finally {File.Delete(path);}
    }
    public static string Rewrite(string src,bool on){
        Require(Status(src)==(on?0:1),"设置已变化或存在自定义提供方。为保留现有设置，未做更改。");
        if(on){
            string nl=src.Contains("\r\n")?"\r\n":"\n";
            return "model_catalog_json = \""+Snapshot.Replace('\\','/')+"\""+nl+src;
        }
        var m=Directive.Match(src);
        int n=m.Length;
        if(m.Index+n<src.Length && src[m.Index+n]=='\n')n++;
        return src.Remove(m.Index,n);
    }
    public static void Validate(){
        string src=Current();
        if(Status(src)==1)src=Rewrite(src,false);
        Require(Rewrite(Rewrite(src,true),false)==src,"恢复验证失败");
        Console.WriteLine("loaded and validated snapshot | chars "+MakeSnapshot(src).Length);
    }
    public static void Change(bool on){
        string src=Current();
        Require(!src.StartsWith("\uFEFF",StringComparison.Ordinal),"当前文件编码有变化，已保留原配置。");
        string next=Rewrite(src,on);
        string data=on?MakeSnapshot(src):null;
        string dir=Path.Combine(Home,"connection-backups");
        Directory.CreateDirectory(dir);
        string tag=DateTime.Now.ToString("yyyyMMdd-HHmmss-fff");
        string tmp=Path.Combine(dir,tag+".tmp");
        if(on){
            if(File.Exists(Snapshot))File.Copy(Snapshot,Path.Combine(dir,tag+".previous.json"),false);
            File.WriteAllText(Snapshot,data,Utf);
            Require(File.ReadAllText(Snapshot,Utf)==data,"模型列表未能保存，保留原配置。");
        }
        File.WriteAllText(tmp,next,Utf);
        Require(Current()==src,"Codex 刚更新了配置，请稍后重试。");
        File.Replace(tmp,Config,Path.Combine(dir,tag+".toml"));
    }
}

