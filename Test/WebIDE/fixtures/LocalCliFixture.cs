// Deterministic native CLI protocol fixture. No model/network/tool execution.
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Collections.Generic;
using System.Web.Script.Serialization;
class LocalCliFixture {
 static JavaScriptSerializer json = new JavaScriptSerializer();
 static void Emit(object value) { Console.WriteLine(json.Serialize(value)); Console.Out.Flush(); }
 static string Option(string[] args,string name) { int n=Array.IndexOf(args,name); return n>=0 && n+1<args.Length ? args[n+1] : null; }
 static int Main(string[] args) {
  if(args.Length==2 && args[0]=="--fixture-child") {File.WriteAllText(args[1],System.Diagnostics.Process.GetCurrentProcess().Id.ToString());Thread.Sleep(120000);return 0;}
  if(Array.IndexOf(args,"--version")>=0 || Array.IndexOf(args,"version")>=0) { Console.WriteLine("Dora deterministic CLI fixture 1"); return 0; }
  string root=Option(args,"--fixture-root"), provider=Option(args,"--fixture-provider");
  if(root==null) return 2;
  Directory.CreateDirectory(root);
  string prompt=Option(args,"--prompt") ?? args[args.Length-1];
  string resume=Option(args,"--resume") ?? Option(args,"--session");
  if(args.Length>1 && args[0]=="exec" && args[1]=="resume") resume=args[args.Length-2];
  string invocation=Path.Combine(root,Guid.NewGuid().ToString("N")+".request.json");
  File.WriteAllText(invocation,json.Serialize(new { args=args, prompt=prompt, resume=resume, cwd=Environment.CurrentDirectory, pid=System.Diagnostics.Process.GetCurrentProcess().Id }),Encoding.UTF8);
  if(resume!=null && !File.Exists(Path.Combine(root,resume))) { Console.Error.WriteLine("session not found");return 1; }
  if(prompt.EndsWith("FAIL_BEFORE_ID")) {Console.Error.WriteLine("Fixture failed before provider identity");return 1;}
  string id=resume ?? ("fixture-"+Guid.NewGuid().ToString("N"));
  File.WriteAllText(Path.Combine(root,id),"active");
  string text=prompt.Contains("DORA_LOCAL_AGENT_OK") ? "DORA_LOCAL_AGENT_OK" : "CLI_REPLY_"+id;
  if(provider=="codex") Emit(new { type="thread.started", thread_id=id });
  else if(provider=="claude-code") Emit(new {type="system",subtype="init",session_id=id});
  else if(provider=="opencode") Emit(new {type="status",sessionID=id});
  if(prompt.Contains("HOLD_CLI")) { File.WriteAllText(Path.Combine(root,id+".running"),"running");
   System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(System.Reflection.Assembly.GetExecutingAssembly().Location,"--fixture-child \""+Path.Combine(root,id+".child.pid")+"\""){UseShellExecute=false,CreateNoWindow=true});
   Thread.Sleep(120000); }
  if(provider=="codex") Emit(new {type="item.completed",item=new {type="agent_message",text=text}});
  else if(provider=="claude-code") {
   Emit(new {type="assistant",session_id=id,message=new {content=new[]{new {type="text",text=text}}}});
   Emit(new {type="result",subtype="success",is_error=false,session_id=id,result=text});
  } else if(provider=="opencode") Emit(new {type="text",sessionID=id,part=new {type="text",text=text}});
  else Emit(new {session_id=id,response=text});
  return 0;
 }
}
