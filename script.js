"use strict";

/* CUPMATCH – Turniermodell. Alle Spielpläne und Tabellen werden aus
   Konfiguration und Ergebnissen deterministisch neu berechnet. */
const CupMatch = (() => {
  const TEAM_COUNTS = [4,6,8,10,12,14,16,20,24];
  const VERSION = 2;
  const MAX_SCORE = 999;
  const letter = i => String.fromCharCode(65+i);
  const record = x => x !== null && typeof x === "object" && !Array.isArray(x);
  const integer = x => Number.isInteger(x) && x >= 0 && x <= MAX_SCORE;
  const nameOK = x => typeof x === "string" && x.trim().length > 0 && x.length <= 60;
  const groupOptions = n => Array.from({length:Math.floor(n/2)-1},(_,i)=>i+2);
  const qualifierOptions = (n,g) => Array.from({length:Math.floor(n/g)},(_,i)=>i+1);
  function configError(c) {
    if (!record(c) || !TEAM_COUNTS.includes(c.teamCount)) return "Bitte eine gültige Teamanzahl wählen.";
    if (!["groups","league"].includes(c.mode)) return "Bitte einen gültigen Turniermodus wählen.";
    if (c.mode === "groups") {
      if (!groupOptions(c.teamCount).includes(c.groupCount)) return "Jede Gruppe benötigt mindestens zwei Teams.";
      if (!qualifierOptions(c.teamCount,c.groupCount).includes(c.qualify)) return "Die kleinste Gruppe hat nicht genügend Teams für diese Qualifikation.";
    }
    return "";
  }
  function createTournament(config, previous=[]) {
    const error = configError(config);
    if (error) throw Error(error);
    const c = {teamCount:config.teamCount,mode:config.mode,groupCount:config.mode==="groups"?config.groupCount:0,qualify:config.mode==="groups"?config.qualify:0};
    return {version:VERSION,stage:"draft",config:c,teams:Array.from({length:c.teamCount},(_,i)=>({
      id:"t"+i, name:previous[i]?.name || "Team "+letter(i), players:previous[i]?.players?.slice() || ["",""]
    })), results:{}, koResults:{}};
  }
  function validateTeams(teams) {
    const names = new Set();
    for (const t of teams) {
      if (!nameOK(t.name) || !Array.isArray(t.players) || t.players.length!==2 || !t.players.every(nameOK)) return "Bitte für jedes Team einen Namen und zwei Spielernamen eintragen.";
      const n=t.name.trim().toLocaleLowerCase("de");
      if (names.has(n)) return "Bitte eindeutige Teamnamen verwenden.";
      names.add(n);
    }
    return "";
  }
  function groupsFor(s) {
    if(s.config.mode==="league") return [{id:"L",name:"Jeder-gegen-Jeden",teamIds:s.teams.map(t=>t.id)}];
    const gs=Array.from({length:s.config.groupCount},(_,i)=>({id:letter(i),name:"Gruppe "+letter(i),teamIds:[]}));
    s.teams.forEach((t,i)=>gs[i%gs.length].teamIds.push(t.id));
    return gs;
  }
  // Kreisverfahren: bei ungerader Gruppengröße ist null der spielfreie Platz.
  function roundRobin(ids,group) {
    let a=ids.slice();
    if(a.length%2) a.push(null);
    const matches=[];
    for(let r=1;r<a.length;r++) {
      for(let j=0;j<a.length/2;j++){
        const first=a[j],second=a[a.length-1-j];
        if(first!==null && second!==null) {
          const pair=r%2===0?[second,first]:[first,second];
          matches.push({id:"G-"+group+"-"+r+"-"+(j+1),group,round:r,phase:"regular",a:pair[0],b:pair[1]});
        }
      }
      a=[a[0],a[a.length-1],...a.slice(1,-1)];
    }
    return matches;
  }
  function scheduleFor(s) {
    // Gleiche Gruppenspielrunden folgen direkt aufeinander, mit stabilen Nummern.
    return groupsFor(s).flatMap(g=>roundRobin(g.teamIds,g.id))
      .sort((a,b)=>a.round-b.round||a.group.localeCompare(b.group)||a.id.localeCompare(b.id,"de",{numeric:true}))
      .map((m,i)=>({...m,number:i+1,result:s.results[m.id]||null,status:s.results[m.id]?"done":"ready"}));
  }
  function resultError(r,ko=false) {
    if(!record(r)||!integer(r.a)||!integer(r.b)) return "Bitte ganze Becherzahlen von 0 bis 999 eintragen.";
    if(!Array.isArray(r.shooters)||r.shooters.length!==2||r.shooters.some(side=>!Array.isArray(side)||side.length!==2||!side.every(integer))) return "Bitte für alle vier Spieler gültige Becherzahlen eintragen.";
    if(r.shooters[0][0]+r.shooters[0][1]!==r.a) return "Die Einzelbecher von Team 1 stimmen nicht mit seinem Ergebnis überein.";
    if(r.shooters[1][0]+r.shooters[1][1]!==r.b) return "Die Einzelbecher von Team 2 stimmen nicht mit seinem Ergebnis überein.";
    if(ko && r.a===r.b) {
      if(!record(r.tie)||!integer(r.tie.a)||!integer(r.tie.b)||r.tie.a===r.tie.b) return "Bitte ein eindeutiges Stechen mit unterschiedlichen Becherzahlen angeben.";
    } else if(r.tie!==null) return "Ein Stechen ist nur bei Gleichstand in einem KO-Spiel zulässig.";
    return "";
  }
  function winnerOf(m) {
    if(!m.result) return null;
    const r=m.result;
    if(r.a!==r.b) return r.a>r.b?m.a:m.b;
    return r.tie?(r.tie.a>r.tie.b?m.a:m.b):null;
  }
  function loserOf(m) { const w=winnerOf(m);return w===m.a?m.b:w===m.b?m.a:null; }
  function tableFor(ids,matches) {
    const base=ids.map((id,index)=>({id,index,played:0,w:0,d:0,l:0,scored:0,against:0,diff:0,points:0}));
    const lookup=new Map(base.map(row=>[row.id,row]));
    for(const m of matches) {
      if(!m.result || !lookup.has(m.a)||!lookup.has(m.b)) continue;
      const a=lookup.get(m.a),b=lookup.get(m.b),r=m.result;
      a.played++;b.played++;a.scored+=r.a;b.scored+=r.b;a.against+=r.b;b.against+=r.a;
      if(r.a>r.b){a.w++;a.points+=3;b.l++;}
      else if(r.b>r.a){b.w++;b.points+=3;a.l++;}
      else{a.d++;b.d++;a.points++;b.points++;}
    }
    base.forEach(r=>r.diff=r.scored-r.against);
    const primary=(a,b)=>b.points-a.points||b.diff-a.diff||b.scored-a.scored;
    base.sort((a,b)=>primary(a,b)||a.index-b.index);
    // Direktvergleich als Mini-Tabelle der gleichplatzierten Teams,
    // vermeidet nicht-transitive Vergleiche bei drei oder mehr Teams.
    for(let start=0;start<base.length;) {
      let end=start+1;
      while(end<base.length && primary(base[start],base[end])===0)end++;
      if(end-start>1) {
        const tied=base.slice(start,end), set=new Set(tied.map(x=>x.id));
        const mini=new Map(tied.map(x=>[x.id,{points:0,diff:0,scored:0}]));
        for(const m of matches) {
          if(!m.result||!set.has(m.a)||!set.has(m.b))continue;
          const a=mini.get(m.a),b=mini.get(m.b),r=m.result;
          a.points+=r.a>r.b?3:r.a===r.b?1:0;b.points+=r.b>r.a?3:r.b===r.a?1:0;
          a.diff+=r.a-r.b;b.diff+=r.b-r.a;a.scored+=r.a;b.scored+=r.b;
        }
        tied.sort((a,b)=>{const x=mini.get(a.id),y=mini.get(b.id);return y.points-x.points||y.diff-x.diff||y.scored-x.scored||a.index-b.index;});
        base.splice(start,tied.length,...tied);
      }
      start=end;
    }
    return base;
  }
  function roundLabel(remaining) {
    return ({2:"Finale",4:"Halbfinale",8:"Viertelfinale",16:"Achtelfinale",32:"Sechzehntelfinale"})[remaining]||"KO-Runde";
  }
  function bracketSize(n) { return 2**Math.ceil(Math.log2(n)); }
  // Minimale Kosten für eine bijektive Zuordnung (ungarischer Algorithmus).
  // Gruppeninterne Duelle werden nach Möglichkeit vermieden.
  function assign(cost) {
    const n=cost.length,u=Array(n+1).fill(0),v=Array(n+1).fill(0),p=Array(n+1).fill(0),way=Array(n+1).fill(0);
    for(let i=1;i<=n;i++){
      p[0]=i;let j0=0;const min=Array(n+1).fill(Infinity),used=Array(n+1).fill(false);
      do {
        used[j0]=true;const i0=p[j0];let delta=Infinity,j1=0;
        for(let j=1;j<=n;j++)if(!used[j]){
          const cur=cost[i0-1][j-1]-u[i0]-v[j];
          if(cur<min[j]){min[j]=cur;way[j]=j0;}
          if(min[j]<delta){delta=min[j];j1=j;}
        }
        for(let j=0;j<=n;j++){if(used[j]){u[p[j]]+=delta;v[j]-=delta;}else min[j]-=delta;}
        j0=j1;
      }while(p[j0]!==0);
      do{const j1=way[j0];p[j0]=p[j1];j0=j1;}while(j0);
    }
    const result=Array(n);
    for(let j=1;j<=n;j++)result[p[j]-1]=j-1;
    return result;
  }
  function firstPairs(seeds,groupCount,qualify) {
    const n=seeds.length,size=bracketSize(n),half=size/2;
    // Für zwei Qualifikanten je Gruppe und volle Runde: gekreuzte Nachbargruppen.
    if(n===size && qualify===2 && groupCount%2===0) {
      const pairs=[];
      for(let i=0;i<groupCount;i+=2)pairs.push([seeds[i],seeds[groupCount+i+1]]);
      for(let i=0;i<groupCount;i+=2)pairs.push([seeds[i+1],seeds[groupCount+i]]);
      return pairs;
    }
    // Freilose für die höchstgesetzten Teams; untere Hälfte ist die Gegnerschaft.
    const top=seeds.slice(0,half), lower=seeds.slice(half).reverse(),byes=size-n;
    const remainingTop=top.slice(byes);
    const map=assign(remainingTop.map((a,i)=>lower.map((b,j)=>(a.group===b.group?10000:0)+Math.abs(i-j)*10+j)));
    const bySeed=top.map((a,i)=>[a,i<byes?null:lower[map[i-byes]]]);
    // Standard-Setzbaum: höchste Seeds in getrennten Bracket-Hälften.
    let order=[1,2];
    while(order.length<half)order=order.flatMap(x=>[x,order.length*2+1-x]);
    if(half===1)order=[1];
    return order.map(i=>bySeed[i-1]);
  }
  const staticSlot=x=>({state:x?"team":"absent",team:x?.id||null,label:x?x.group+" · Platz "+x.rank:"Freilos"});
  function nextSlot(match,loser=false) {
    if(match.status==="waiting"||match.status==="ready") return {state:"pending",team:null,label:(loser?"Verlierer":"Sieger")+" Spiel "+match.number};
    const team=loser?match.loser:match.winner;
    return {state:team?"team":"absent",team,label:team?"":"Freilos"};
  }
  function knockoutFor(s,regular) {
    if(s.config.mode!=="groups"||!regular.every(m=>m.result))return [];
    const groups=groupsFor(s),seeds=[];
    const tables=groups.map(g=>tableFor(g.teamIds,regular));
    for(let rank=0;rank<s.config.qualify;rank++)groups.forEach((g,i)=>seeds.push({id:tables[i][rank].id,group:g.name,rank:rank+1}));
    const size=bracketSize(seeds.length),rounds=[],all=[];
    let number=regular.length;
    function build(id,round,label,left,right,third=false) {
      const m={id,number:++number,round,label,phase:"ko",left,right,a:left.team,b:right.team,third,result:null,winner:null,loser:null,status:"waiting"};
      if(left.state==="pending"||right.state==="pending")return m;
      if(!m.a||!m.b){m.status=m.a||m.b?"bye":"void";m.winner=m.a||m.b;return m;}
      m.status="ready";
      const stored=s.koResults[id];
      if(stored && stored.teams?.[0]===m.a && stored.teams?.[1]===m.b && !resultError(stored.result,true)){
        m.result=stored.result;m.status="done";m.winner=winnerOf(m);m.loser=loserOf(m);
      }
      return m;
    }
    let previous=firstPairs(seeds,groups.length,s.config.qualify).map(([a,b],i)=>build("K-1-"+i,1,roundLabel(size),staticSlot(a),staticSlot(b)));
    rounds.push(previous);all.push(...previous);
    for(let r=2;previous.length>1;r++){
      const next=[];
      for(let i=0;i<previous.length;i+=2)next.push(build("K-"+r+"-"+i/2,r,roundLabel(size/2**(r-1)),nextSlot(previous[i]),nextSlot(previous[i+1])));
      rounds.push(next);all.push(...next);previous=next;
    }
    if(rounds.length>=2){
      const semi=rounds[rounds.length-2];
      all.push(build("K-third",rounds.length,"Spiel um Platz 3",nextSlot(semi[0],true),nextSlot(semi[1],true),true));
    }
    return all;
  }
  function derive(s) {
    const regular=scheduleFor(s),ko=knockoutFor(s,regular),groups=groupsFor(s);
    const qualifiers=s.config.mode==="groups"?s.config.groupCount*s.config.qualify:0;
    const expectedKO=qualifiers?qualifiers-1+(qualifiers>=4?1:0):0;
    const total=regular.length+expectedKO,done=regular.filter(m=>m.result).length+ko.filter(m=>m.status==="done").length;
    const final=ko.find(m=>m.label==="Finale"&&!m.third),third=ko.find(m=>m.third);
    const tables=groups.map(g=>({...g,rows:tableFor(g.teamIds,regular)}));
    const champion=s.config.mode==="league"?(done===total?tables[0].rows[0].id:null):final?.winner||null;
    const podium=s.config.mode==="league"&&champion?tables[0].rows.slice(0,3).map(r=>r.id):[champion,final?.loser||null,third?.winner||null];
    return {regular,ko,groups,tables,qualifiers,expectedKO,total,done,open:total-done,pct:total?Math.floor(done/total*100):0,complete:done===total,champion,podium,matches:[...regular,...ko]};
  }
  function shootersFor(s,d=derive(s)) {
    const rows=s.teams.flatMap(t=>t.players.map((name,i)=>({name,teamId:t.id,player:i,total:0,games:0})));
    const map=new Map(rows.map(row=>[row.teamId+":"+row.player,row]));
    for(const m of d.matches)if(m.status==="done"&&m.result) {
      [m.a,m.b].forEach((team,side)=>{for(let i=0;i<2;i++){const row=map.get(team+":"+i);row.total+=m.result.shooters[side][i];row.games++;}});
    }
    return rows.sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name,"de")||a.teamId.localeCompare(b.teamId)||a.player-b.player);
  }
  function pruneKO(s) {
    const valid=new Set(derive(s).ko.filter(m=>m.status==="done").map(m=>m.id));
    let removed=0;
    for(const id of Object.keys(s.koResults))if(!valid.has(id)){delete s.koResults[id];removed++;}
    return removed;
  }
  function applyResult(s,id,result) {
    const m=derive(s).matches.find(x=>x.id===id);
    if(!m||!["ready","done"].includes(m.status))throw Error("Dieses Spiel ist noch nicht spielbereit.");
    if(result!==null){const err=resultError(result,m.phase==="ko");if(err)throw Error(err);}
    // Nur abhängige KO-Spiele mit unveränderten Teilnehmern bleiben erhalten.
    const next=JSON.parse(JSON.stringify(s));
    if(m.phase==="ko"){
      if(result===null)delete next.koResults[id];else next.koResults[id]={teams:[m.a,m.b],result};
    }else{
      if(result===null)delete next.results[id];else next.results[id]=result;
    }
    const removed=pruneKO(next);
    return {state:next,removed};
  }
  function validateImport(raw) {
    if(!record(raw)||raw.version!==VERSION||!["draft","running"].includes(raw.stage))throw Error("Unbekanntes oder nicht unterstütztes JSON-Format (CUPMATCH Version 2 erforderlich).");
    const error=configError(raw.config);if(error)throw Error(error);
    const s=createTournament(raw.config);
    if(!Array.isArray(raw.teams)||raw.teams.length!==s.teams.length)throw Error("Die Teamanzahl stimmt nicht.");
    s.teams=raw.teams.map((t,i)=>{
      if(!record(t)||t.id!=="t"+i||!nameOK(t.name)||!Array.isArray(t.players)||t.players.length!==2||!t.players.every(x=>typeof x==="string"&&x.length<=60))throw Error("Ungültige Team- oder Spielerdaten.");
      return {id:t.id,name:t.name.trim(),players:t.players.map(x=>x.trim())};
    });
    s.stage=raw.stage;
    if(s.stage==="running"){const e=validateTeams(s.teams);if(e)throw Error(e);}
    if(!record(raw.results)||!record(raw.koResults))throw Error("Ergebnisdaten fehlen.");
    if(s.stage==="draft"&&(Object.keys(raw.results).length||Object.keys(raw.koResults).length))throw Error("Ein Entwurf darf keine Ergebnisse enthalten.");
    const allowed=new Set(scheduleFor(s).map(m=>m.id));
    for(const [id,r] of Object.entries(raw.results)){
      if(!allowed.has(id))throw Error("Unbekanntes Gruppenspiel: "+id);
      const e=resultError(r,false);if(e)throw Error(id+": "+e);
      s.results[id]={a:r.a,b:r.b,shooters:r.shooters.map(x=>x.slice()),tie:null};
    }
    // Ergebnisse nur für tatsächlich erreichbare und passende Paarungen zulassen.
    for(const [id,r] of Object.entries(raw.koResults)){
      if(!/^K-(third|[1-5]-[0-9]+)$/.test(id)||!record(r)||!Array.isArray(r.teams)||r.teams.length!==2||!r.teams.every(x=>s.teams.some(t=>t.id===x)))throw Error("Ungültige KO-Paarung: "+id);
      const e=resultError(r.result,true);if(e)throw Error(id+": "+e);
      s.koResults[id]={teams:r.teams.slice(),result:{a:r.result.a,b:r.result.b,shooters:r.result.shooters.map(x=>x.slice()),tie:r.result.tie?{a:r.result.tie.a,b:r.result.tie.b}:null}};
    }
    if(pruneKO(s)>0)throw Error("KO-Ergebnisse passen nicht zu den qualifizierten Teams oder Vorrundenergebnissen.");
    return s;
  }
  return {TEAM_COUNTS,VERSION,MAX_SCORE,letter,groupOptions,qualifierOptions,configError,createTournament,validateTeams,groupsFor,roundRobin,scheduleFor,resultError,tableFor,firstPairs,derive,shootersFor,applyResult,validateImport,bracketSize,winnerOf};
})();

// Export des reinen Modells für lokale Node.js-Tests; im Browser startet die UI.
if(typeof module!=="undefined"&&module.exports)module.exports=CupMatch;

if(typeof document!=="undefined") {
(() => {
  const M=CupMatch,KEY="cupmatch-tournament-v2",$=id=>document.getElementById(id);
  const escapeHTML=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const esc=escapeHTML, clone=x=>JSON.parse(JSON.stringify(x));
  let state=null,view="overview",editing=null,toastTimer,filter="all",groupFilter="all";
  function toast(message){$("toast").textContent=message;$("toast").hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").hidden=true,4200);}
  function setStatus(message,warning=false){
    $("saveState").textContent=message;$("saveState").title=message;$("saveState").classList.toggle("warning",warning);
  }
  function save() {
    try{localStorage.setItem(KEY,JSON.stringify(state));setStatus("Lokal gespeichert");}
    catch(e){setStatus("Nicht gespeichert",true);toast("Lokale Speicherung fehlgeschlagen. Bitte exportiere den Turnierstand als JSON.");}
  }
  function load() {
    try{
      const data=localStorage.getItem(KEY);
      if(data){state=M.validateImport(JSON.parse(data));setStatus("Lokal gespeichert");}
    }catch(e){setStatus("Speicherstand nicht lesbar",true);alert("Gespeicherter Turnierstand konnte nicht geladen werden: "+e.message);}
    if(state?.stage==="running")showApp();
    else if(state?.stage==="draft")showTeams();
    else showSetup();
  }
  function team(id){return state.teams.find(t=>t.id===id);}
  function teamHTML(id,placeholder="Noch offen",players=true) {
    const t=team(id);
    return t?'<span class="team-name">'+esc(t.name)+'</span>'+(players?'<span class="team-players">'+esc(t.players.join(" & "))+'</span>':""):'<span class="muted">'+esc(placeholder)+'</span>';
  }
  function options(el,values,preferred,label){
    el.replaceChildren(...values.map(v=>{const o=document.createElement("option");o.value=v;o.textContent=label(v);return o;}));
    el.value=values.includes(preferred)?preferred:values[0];
  }
  function setupConfig(){return {teamCount:Number($("teamCount").value),mode:$("mode").value,groupCount:Number($("groupCount").value),qualify:Number($("qualifyCount").value)};}
  function updateOptions(rebuildGroups=true){
    const n=Number($("teamCount").value),mode=$("mode").value,isGroup=mode==="groups";
    $("groupsField").hidden=!isGroup;$("qualifyField").hidden=!isGroup;
    const g=$("groupCount"),q=$("qualifyCount");
    if(rebuildGroups)options(g,M.groupOptions(n),Number(g.value)||2,v=>v+" Gruppen");
    options(q,M.qualifierOptions(n,Number(g.value)),Number(q.value)||2,v=>v+(v===1?" Team":" Teams"));
    updatePreview();
  }
  function updatePreview(){
    const c=setupConfig(),e=M.configError(c);
    $("setupError").textContent=e;$("setupForm").querySelector("button[type=submit]").disabled=!!e;
    if(e){$("setupPreview").textContent="Bitte Konfiguration anpassen.";return;}
    const d=M.derive(M.createTournament(c));
    const tiles=[[c.teamCount*2,"Spieler"],[d.regular.length,c.mode==="groups"?"Gruppenspiele":"Ligaspiele"],[d.expectedKO,c.mode==="groups"?"KO-Spiele":"KO-Spiele (keine)"]];
    const sizes=d.groups.map(g=>g.teamIds.length);
    $("setupPreview").innerHTML='<div class="preview-grid">'+tiles.map(([v,l])=>'<div><strong>'+v+'</strong><span>'+esc(l)+'</span></div>').join("")+'</div><p>'+
      (c.mode==="groups" ? esc("Gruppen mit "+Math.min(...sizes)+(Math.min(...sizes)===Math.max(...sizes)?"":"–"+Math.max(...sizes))+" Teams. "+d.qualifiers+" qualifizieren sich; "+(M.bracketSize(d.qualifiers)-d.qualifiers)+" Freilose.") : esc((c.teamCount-1)+" Spielrunden, jedes Team trifft einmal auf jedes andere."))+'</p>';
  }
  function screen(which){["setupScreen","teamScreen","appScreen"].forEach(x=>$(x).hidden=x!==which);}
  function showSetup(){
    screen("setupScreen");const c=state?.config;
    options($("teamCount"),M.TEAM_COUNTS,c?.teamCount||8,v=>v+" Teams · "+v*2+" Spieler");
    $("mode").value=c?.mode||"groups";
    options($("groupCount"),M.groupOptions(Number($("teamCount").value)),c?.groupCount||2,v=>v+" Gruppen");
    options($("qualifyCount"),M.qualifierOptions(Number($("teamCount").value),Number($("groupCount").value)),c?.qualify||2,v=>v+(v===1?" Team":" Teams"));
    updateOptions(false);window.scrollTo(0,0);
  }
  function teamFields(t,i,withName){
    return '<article class="panel team-card" data-team-index="'+i+'"><div class="team-card-header"><h3>'+esc(t.name)+'</h3><span class="team-icon">'+M.letter(i)+'</span></div><div class="team-fields">'+
      (withName?'<label>Teamname<input name="team" maxlength="60" required value="'+esc(t.name)+'"></label>':"")+
      t.players.map((p,j)=>'<label>Spieler '+(j+1)+'<input name="player'+j+'" maxlength="60" required autocomplete="off" placeholder="Name eingeben" value="'+esc(p)+'"></label>').join("")+'</div></article>';
  }
  function readTeamFields(root,base){
    return Array.from(root.querySelectorAll("[data-team-index]")).map((card,i)=>({
      id:base[i].id,name:(card.querySelector('[name="team"]')?.value??base[i].name).trim(),
      players:[card.querySelector('[name="player0"]').value.trim(),card.querySelector('[name="player1"]').value.trim()]
    }));
  }
  function showTeams(){
    screen("teamScreen");$("teamMeta").textContent=state.teams.length+" Teams · "+state.teams.length*2+" Spieler";
    $("teamInputs").innerHTML=state.teams.map((t,i)=>teamFields(t,i,false)).join("");$("teamError").textContent="";window.scrollTo(0,0);
  }
  function showApp(){screen("appScreen");render();window.scrollTo(0,0);}
  function setView(v,scroll=true){view=v;render();if(scroll)window.scrollTo({top:0,behavior:"instant"});}
  const statusText=m=>({done:"Abgeschlossen",ready:"Offen",waiting:"Wartet",bye:"Freilos",void:"Entfällt"})[m.status];
  function badge(m){return '<span class="pill '+(m.status==="done"||m.status==="bye"?"good":m.status==="ready"?"open":"")+'">'+statusText(m)+'</span>';}
  function phaseName(m){return m.phase==="ko"?m.label:(m.group==="L"?"Runde "+m.round:"Gruppe "+m.group+" · Runde "+m.round);}
  function scoreHTML(m){
    return m.result?'<div class="match-score">'+m.result.a+':'+m.result.b+(m.result.tie?'<small>Stechen '+m.result.tie.a+':'+m.result.tie.b+'</small>':"")+'</div>':'<div class="match-score pending">– : –</div>';
  }
  function matchHTML(m){
    const can=["ready","done"].includes(m.status);
    return '<article class="match-row"><div class="match-id">#'+m.number+' · '+esc(phaseName(m))+'<br>'+badge(m)+'</div><div class="match-team '+(m.winner===m.a&&m.a?"winner":"")+'">'+teamHTML(m.a,m.left?.label)+'</div>'+scoreHTML(m)+'<div class="match-team away '+(m.winner===m.b&&m.b?"winner":"")+'">'+teamHTML(m.b,m.right?.label)+'</div>'+
      (can?'<button class="button secondary" type="button" data-match="'+m.id+'">'+(m.result?"Bearbeiten":"Ergebnis eintragen")+'</button>':'<span class="field-note">'+(m.status==="bye"?"Automatisch weiter":m.status==="void"?"Kein Spiel nötig":"Noch nicht spielbereit")+'</span>')+'</article>';
  }
  function standingsTable(rows,q=0){
    return '<div class="table-wrap" tabindex="0" role="region" aria-label="Rangliste, horizontal scrollbar"><table><thead><tr><th>Platz</th><th>Team</th><th title="Spiele">Spiele</th><th title="Siege">S</th><th title="Unentschieden">U</th><th title="Niederlagen">N</th><th>Becher</th><th>Diff.</th><th>Punkte</th></tr></thead><tbody>'+
      rows.map((r,i)=>'<tr class="'+(i<q?"qualifying":"")+'"><td class="place">'+(i+1)+'</td><td>'+teamHTML(r.id)+'</td><td>'+r.played+'</td><td>'+r.w+'</td><td>'+r.d+'</td><td>'+r.l+'</td><td>'+r.scored+':'+r.against+'</td><td class="'+(r.diff>0?"positive":r.diff<0?"negative":"")+'">'+(r.diff>0?"+":"")+r.diff+'</td><td class="points">'+r.points+'</td></tr>').join("")+'</tbody></table></div>';
  }
  const sortNote='<p class="field-note">Sortierung: Punkte, Becherdifferenz, erzielte Becher, direkter Vergleich. Bei vollständigem Gleichstand entscheidet die ursprüngliche Teamreihenfolge.</p>';
  function groupCard(g){
    const q=state.config.mode==="groups"?state.config.qualify:0;
    return '<section class="panel"><div class="panel-heading"><h2>'+esc(g.name==="Jeder-gegen-Jeden"?"Tabelle":g.name)+'</h2>'+(q?'<span class="pill good">Top '+q+' qualifizieren sich</span>':"")+'</div>'+standingsTable(g.rows,q)+'</section>';
  }
  function podium(d){
    if(!d.champion)return "";
    return '<section class="panel champion-card section-space"><p class="eyebrow">'+(d.complete?"Turnier abgeschlossen":"Finale entschieden")+'</p><h2>'+esc(team(d.champion).name)+' gewinnt!</h2><p class="muted">'+esc(team(d.champion).players.join(" & "))+'</p><div class="podium">'+[1,0,2].map(i=>'<div class="podium-card '+(i===0?"first":"")+'"><span class="podium-rank">'+(i+1)+'. Platz</span>'+teamHTML(d.podium[i],i===2&&d.qualifiers===2?"Nicht ausgespielt":"Noch offen")+'</div>').join("")+'</div></section>';
  }
  function overview(d){
    const next=d.matches.filter(m=>m.status==="ready").slice(0,5);
    const stat=(l,v,extra="")=>'<div class="panel stat '+extra+'"><span class="stat-label">'+l+'</span><strong class="stat-value">'+v+'</strong></div>';
    return '<div class="stats-grid">'+stat("Teams",state.teams.length)+stat("Abgeschlossen",d.done)+stat("Noch offen",d.open)+stat("Fortschritt",d.pct+"%","accent")+'</div>'+
      '<section class="panel"><div class="panel-heading"><h2>Turnierfortschritt</h2><span class="muted">'+d.done+' von '+d.total+' Spielen</span></div><div class="progress-track" role="progressbar" aria-label="Turnierfortschritt" aria-valuenow="'+d.pct+'" aria-valuemin="0" aria-valuemax="100"><div class="progress-fill" style="width:'+d.pct+'%"></div></div><p class="field-note">'+(d.complete?"Alle Spiele abgeschlossen.":state.config.mode==="groups"&&!d.ko.length?"Gruppenphase läuft · "+d.expectedKO+" KO-Spiele folgen.":state.config.mode==="groups"?"KO-Phase läuft.":"Ligaphase läuft.")+'</p></section>'+
      podium(d)+'<div class="overview-layout section-space"><div><div class="panel-heading"><h2>'+ (state.config.mode==="groups"?"Gruppentabellen":"Aktueller Tabellenstand")+'</h2><button class="button secondary compact" data-go="groups">Tabellen öffnen</button></div><div class="group-grid">'+d.tables.map(groupCard).join("")+'</div>'+sortNote+'</div><div><section class="panel"><div class="panel-heading"><h2>Nächste Begegnungen</h2><button class="button secondary compact" data-go="schedule">Spielplan</button></div>'+(next.length?'<div class="match-list">'+next.map(matchHTML).join("")+'</div>':'<div class="empty">Keine offenen, spielbereiten Begegnungen.</div>')+'</section>'+
      (state.config.mode==="groups"?'<section class="panel"><div class="panel-heading"><h2>KO-Phase</h2><span class="pill '+(d.ko.length?"good":"")+'">'+(d.ko.length?"Freigeschaltet":"Gesperrt")+'</span></div><p class="field-note">'+(d.ko.length?d.qualifiers+" Teams in der KO-Phase.":"Wird nach dem letzten Gruppenspiel automatisch erstellt.")+'</p><button class="button secondary wide section-space" data-go="knockout">KO-Phase öffnen</button></section>':"")+'</div></div>';
  }
  function scheduleBlocks(d,printing=false){
    const matches=d.matches.filter(m=>printing||((filter==="all"||(filter==="done"?m.status==="done":m.status!=="done"&&m.status!=="bye"&&m.status!=="void"))&&(groupFilter==="all"|| (groupFilter==="ko"?m.phase==="ko":m.group===groupFilter))));
    const blocks=[];
    for(const g of d.groups){
      const ms=matches.filter(m=>m.group===g.id);
      if(!ms.length)continue;
      blocks.push({title:g.name,rounds:[...new Set(ms.map(m=>m.round))].map(r=>({name:"Spielrunde "+r,matches:ms.filter(m=>m.round===r)}))});
    }
    const ko=matches.filter(m=>m.phase==="ko");
    if(ko.length)blocks.push({title:"KO-Phase",rounds:[...new Set(ko.map(m=>m.label))].map(label=>({name:label,matches:ko.filter(m=>m.label===label)}))});
    return blocks;
  }
  function scheduleView(d){
    const blocks=scheduleBlocks(d);
    return '<div class="schedule-toolbar"><div><h2>Spielplan</h2><p class="field-note">'+d.regular.length+' Vorrundenspiele'+(state.config.mode==="groups"?" · "+d.expectedKO+" KO-Spiele":"")+'</p></div><div class="filters"><select id="groupFilter" aria-label="Phase oder Gruppe filtern"><option value="all">Alle Bereiche</option>'+d.groups.map(g=>'<option value="'+g.id+'" '+(groupFilter===g.id?"selected":"")+'>'+esc(g.name)+'</option>').join("")+(state.config.mode==="groups"?'<option value="ko" '+(groupFilter==="ko"?"selected":"")+'>KO-Phase</option>':"")+'</select><select id="statusFilter" aria-label="Spielstatus filtern"><option value="all">Alle Status</option><option value="open" '+(filter==="open"?"selected":"")+'>Offene Spiele</option><option value="done" '+(filter==="done"?"selected":"")+'>Abgeschlossen</option></select><button class="button secondary compact" data-print>Drucken</button></div></div>'+
      (blocks.length?blocks.map(b=>'<section class="panel section-space"><h2>'+esc(b.title)+'</h2>'+b.rounds.map(r=>'<h3 class="round-title">'+esc(r.name)+'</h3><div class="match-list">'+r.matches.map(matchHTML).join("")+'</div>').join("")+'</section>').join(""):'<div class="empty">Keine Begegnungen für diese Auswahl.</div>');
  }
  function groupsView(d){return '<div class="panel-heading"><h2>'+ (state.config.mode==="groups"?"Gruppentabellen":"Ligatabelle")+'</h2><span class="muted">'+d.groups.length+' '+(state.config.mode==="groups"?"Gruppen":"Liga")+'</span></div><div class="'+(d.groups.length>1?"group-grid":"")+'">'+d.tables.map(groupCard).join("")+'</div>'+sortNote;}
  function bracketMatch(m){
    return '<div class="bracket-match"><div class="match-id"><span>Spiel #'+m.number+'</span>'+badge(m)+'</div>'+[[m.a,m.left,m.result?.a],[m.b,m.right,m.result?.b]].map(([id,slot,score])=>'<div class="bracket-team '+(id&&id===m.winner?"winner":"")+'"><div>'+teamHTML(id,slot.label)+'</div><strong>'+ (score??"–")+'</strong></div>').join("")+
      (m.result?.tie?'<p class="field-note">Stechen: '+m.result.tie.a+':'+m.result.tie.b+'</p>':"")+ (["ready","done"].includes(m.status)?'<button class="button secondary compact" data-match="'+m.id+'">'+(m.result?"Ergebnis bearbeiten":"Ergebnis eintragen")+'</button>':'<p class="field-note">'+(m.status==="bye"?"Freilos – automatisch weiter":m.status==="void"?"Kein weiteres Spiel erforderlich":"Wartet auf vorherige Begegnungen")+'</p>')+'</div>';
  }
  function knockoutView(d){
    if(state.config.mode==="league")return '<section class="panel"><h2>Keine KO-Phase</h2><p class="field-note">Im Jeder-gegen-Jeden-Modus entscheidet die Abschlusstabelle über den Turniersieg.</p><button class="button secondary section-space" data-go="groups">Zur Ligatabelle</button></section>';
    if(!d.ko.length)return '<section class="panel"><p class="eyebrow">Noch gesperrt</p><h2>KO-Phase</h2><p class="muted section-space">Sobald alle Gruppenspiele abgeschlossen sind, werden die Paarungen automatisch aus den Gruppenplatzierungen erstellt.</p><div class="progress-track"><div class="progress-fill" style="width:'+Math.round(d.done/d.regular.length*100)+'%"></div></div><p class="field-note">'+d.done+' / '+d.regular.length+' Gruppenspiele · '+d.qualifiers+' Qualifikanten</p><button class="button secondary section-space" data-go="schedule">Zum Spielplan</button></section>';
    return '<div class="panel-heading"><div><h2>K.-o.-Spielbaum</h2><p class="field-note">'+d.qualifiers+' qualifizierte Teams · '+(M.bracketSize(d.qualifiers)-d.qualifiers)+' Freilose</p></div><span class="pill good">Freigeschaltet</span></div>'+podium(d)+'<div class="bracket section-space">'+[...new Set(d.ko.map(m=>m.label))].map(label=>'<section class="bracket-column"><h3>'+esc(label)+'</h3>'+d.ko.filter(m=>m.label===label).map(bracketMatch).join("")+'</section>').join("")+'</div><p class="field-note">Freilose sind keine absolvierten Spiele. Bei drei Qualifikanten geht Platz 3 automatisch an den Halbfinalverlierer; bei zwei Qualifikanten entfällt Platz 3. Stechen werden separat erfasst.</p>';
  }
  function shootersView(d){
    const rows=M.shootersFor(state,d),best=rows[0]?.total||0;
    return '<section class="panel"><div class="panel-heading"><h2>Becherschützen</h2><span class="pill">'+rows.length+' Spieler</span></div>'+
      (best?'<div class="shooter-highlight"><strong class="big">'+best+'</strong><div><p class="eyebrow">Beste Becherschützen</p><strong>'+esc(rows.filter(r=>r.total===best).map(r=>r.name).join(", "))+'</strong><p class="field-note">Erzielte Becher</p></div></div>':"")+
      '<div class="table-wrap" tabindex="0" role="region" aria-label="Becherschützen-Rangliste"><table><thead><tr><th>Platz</th><th>Spieler</th><th>Team</th><th>Becher</th><th>Spiele</th><th>Ø pro Spiel</th></tr></thead><tbody>'+
      rows.map((r,i)=>{const rank=rows.findIndex(x=>x.total===r.total)+1;return '<tr class="'+(best>0&&r.total===best?"qualifying":"")+'"><td class="place">'+rank+'</td><td class="team-name">'+esc(r.name)+'</td><td>'+esc(team(r.teamId).name)+'</td><td class="points">'+r.total+'</td><td>'+r.games+'</td><td>'+(r.games?(r.total/r.games).toLocaleString("de-DE",{minimumFractionDigits:2,maximumFractionDigits:2}):"–")+'</td></tr>';}).join("")+
      '</tbody></table></div><p class="field-note">Alle regulären und KO-Spiele werden berücksichtigt. Freilose und separate Stechen zählen nicht zur individuellen Becherstatistik.</p></section>';
  }
  function render(){
    if(!state||state.stage!=="running")return;
    const d=M.derive(state);
    $("phaseLabel").textContent=d.complete?"Turnier abgeschlossen":d.ko.length?"KO-Phase läuft":state.config.mode==="groups"?"Gruppenphase läuft":"Liga läuft";
    $("tournamentMeta").textContent=state.teams.length+" Teams · "+state.teams.length*2+" Spieler · "+(state.config.mode==="groups"?state.config.groupCount+" Gruppen":"Jeder-gegen-Jeden");
    document.querySelectorAll(".tab").forEach(el=>{if(el.dataset.view===view)el.setAttribute("aria-current","page");else el.removeAttribute("aria-current");if(el.dataset.view==="groups")el.textContent=state.config.mode==="league"?"Tabelle":"Gruppen";});
    $("viewRoot").innerHTML=({overview,schedule:scheduleView,groups:groupsView,knockout:knockoutView,shooters:shootersView}[view]||overview)(d);
    buildPrint(d);
  }
  function buildPrint(d){
    const blocks=scheduleBlocks(d,true),name=(id,placeholder)=>id?team(id).name+" ("+team(id).players.join(" & ")+")":placeholder||"Noch offen";
    $("printRoot").innerHTML='<h1>Beer-Pong Cup – Spielplan</h1><p>'+esc($("tournamentMeta").textContent)+' · '+d.done+' / '+d.total+' Spiele abgeschlossen</p>'+blocks.map(b=>'<h2>'+esc(b.title)+'</h2>'+b.rounds.map(r=>'<h3>'+esc(r.name)+'</h3><table><thead><tr><th>#</th><th>Team 1</th><th>Ergebnis</th><th>Team 2</th><th>Status</th></tr></thead><tbody>'+r.matches.map(m=>'<tr><td>'+m.number+'</td><td>'+esc(name(m.a,m.left?.label))+'</td><td>'+(m.result?m.result.a+":"+m.result.b+(m.result.tie?" (Stechen "+m.result.tie.a+":"+m.result.tie.b+")":""):"–")+'</td><td>'+esc(name(m.b,m.right?.label))+'</td><td>'+statusText(m)+'</td></tr>').join("")+'</tbody></table>').join("")).join("")+(state.config.mode==="groups"&&!d.ko.length?'<h2>KO-Phase</h2><p>Die Paarungen werden nach Abschluss aller Gruppenspiele erstellt.</p>':"");
  }
  function inputNumber(id){const v=$(id).value;return v.trim()===""?NaN:Number(v);}
  function updateTie(){
    const a=inputNumber("scoreA"),b=inputNumber("scoreB");
    $("shootoutField").hidden=!(editing?.phase==="ko"&&Number.isInteger(a)&&a===b);
  }
  function openMatch(id){
    const m=M.derive(state).matches.find(x=>x.id===id);if(!m||!["ready","done"].includes(m.status))return;
    editing=m;
    $("matchTitle").textContent=m.result?"Ergebnis bearbeiten":"Ergebnis eintragen";$("matchInfo").textContent="Spiel #"+m.number+" · "+phaseName(m);
    $("scoreLabelA").textContent=team(m.a).name;$("scoreLabelB").textContent=team(m.b).name;$("tieLabelA").textContent=team(m.a).name;$("tieLabelB").textContent=team(m.b).name;
    $("scoreA").value=m.result?.a??"";$("scoreB").value=m.result?.b??"";
    $("tieA").value=m.result?.tie?.a??"";$("tieB").value=m.result?.tie?.b??"";
    $("shooterInputs").innerHTML=[m.a,m.b].map((id,side)=>'<div class="shooter-card"><h3>'+esc(team(id).name)+'</h3>'+team(id).players.map((p,i)=>'<label><span>'+esc(p)+'</span><input id="sh'+side+i+'" type="number" inputmode="numeric" min="0" max="999" step="1" required value="'+(m.result?.shooters?.[side]?.[i]??"")+'" placeholder="0"></label>').join("")+'</div>').join("");
    $("matchError").textContent="";$("deleteResult").hidden=!m.result;updateTie();$("matchDialog").showModal();$("scoreA").focus();
  }
  function commitMatch(result){
    if(!editing)return;
    try{
      const oldKO=M.derive(state).ko.length,change=M.applyResult(state,editing.id,result);
      if(change.removed&&!confirm(change.removed+" abhängige KO-Ergebnis(se) müssen wegen der geänderten Paarungen gelöscht werden. Fortfahren?"))return;
      state=change.state;save();$("matchDialog").close();render();
      toast(!oldKO&&M.derive(state).ko.length?"Gruppenphase abgeschlossen – KO-Phase erstellt!":result?"Ergebnis gespeichert.":"Ergebnis gelöscht.");
    }catch(e){$("matchError").textContent=e.message;}
  }
  function exportFile(){
    if(!state){toast("Noch kein Turnier zum Exportieren vorhanden.");return;}
    const blob=new Blob([JSON.stringify(state,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download="cupmatch-turnier.json";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function importFile(file){
    if(!file)return;
    try{
      if(file.size>5*1024*1024)throw Error("Die JSON-Datei ist zu groß (maximal 5 MB).");
      const imported=M.validateImport(JSON.parse(await file.text()));
      if(state&&!confirm("Der Import ersetzt das aktuelle Turnier. Fortfahren?"))return;
      state=imported;view="overview";filter="all";groupFilter="all";save();
      if(state.stage==="running")showApp();else showTeams();toast("Turnierstand importiert.");
    }catch(e){alert("Import fehlgeschlagen: "+e.message);}
  }
  $("setupForm").addEventListener("submit",e=>{e.preventDefault();try{state=M.createTournament(setupConfig(),state?.stage==="draft"?state.teams:[]);save();showTeams();}catch(err){$("setupError").textContent=err.message;}});
  $("teamCount").addEventListener("change",()=>updateOptions());$("mode").addEventListener("change",()=>updateOptions());
  $("groupCount").addEventListener("change",()=>updateOptions(false));$("qualifyCount").addEventListener("change",updatePreview);
  $("backBtn").addEventListener("click",showSetup);
  $("teamInputs").addEventListener("input",()=>{state.teams=readTeamFields($("teamInputs"),state.teams);save();});
  $("teamForm").addEventListener("submit",e=>{e.preventDefault();const teams=readTeamFields($("teamInputs"),state.teams),err=M.validateTeams(teams);if(err){$("teamError").textContent=err;return;}state.teams=teams;state.stage="running";view="overview";filter="all";groupFilter="all";save();showApp();});
  $("appScreen").addEventListener("click",e=>{const button=e.target.closest("button");if(!button)return;if(button.dataset.view)setView(button.dataset.view);else if(button.dataset.go)setView(button.dataset.go);else if(button.dataset.match)openMatch(button.dataset.match);else if(button.hasAttribute("data-print"))window.print();});
  $("viewRoot").addEventListener("change",e=>{if(e.target.id==="groupFilter"){groupFilter=e.target.value;render();$("groupFilter")?.focus();}else if(e.target.id==="statusFilter"){filter=e.target.value;render();$("statusFilter")?.focus();}});
  $("scoreA").addEventListener("input",updateTie);$("scoreB").addEventListener("input",updateTie);
  $("matchForm").addEventListener("submit",e=>{e.preventDefault();if(!editing)return;const a=inputNumber("scoreA"),b=inputNumber("scoreB"),result={a,b,shooters:[[inputNumber("sh00"),inputNumber("sh01")],[inputNumber("sh10"),inputNumber("sh11")]],tie:editing.phase==="ko"&&a===b?{a:inputNumber("tieA"),b:inputNumber("tieB")}:null};const err=M.resultError(result,editing.phase==="ko");if(err){$("matchError").textContent=err;return;}commitMatch(result);});
  $("deleteResult").addEventListener("click",()=>{if(confirm("Dieses Ergebnis wirklich löschen?"))commitMatch(null);});
  $("matchDialog").addEventListener("close",()=>editing=null);
  document.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>$(b.dataset.close).close()));
  $("editTeamsBtn").addEventListener("click",()=>{$("editTeamInputs").innerHTML=state.teams.map((t,i)=>teamFields(t,i,true)).join("");$("editTeamsError").textContent="";$("teamsDialog").showModal();});
  $("editTeamsForm").addEventListener("submit",e=>{e.preventDefault();const teams=readTeamFields($("editTeamInputs"),state.teams),err=M.validateTeams(teams);if(err){$("editTeamsError").textContent=err;return;}state.teams=teams;save();$("teamsDialog").close();render();toast("Team- und Spielernamen aktualisiert.");});
  $("resetBtn").addEventListener("click",()=>{if(!confirm("Das komplette Turnier und alle Ergebnisse wirklich löschen?"))return;try{localStorage.removeItem(KEY);}catch(e){alert("Lokaler Speicher konnte nicht gelöscht werden. Bitte Browser-Einstellungen prüfen.");return;}state=null;view="overview";filter="all";groupFilter="all";setStatus("Bereit");showSetup();toast("Turnier zurückgesetzt.");});
  $("exportBtn").addEventListener("click",exportFile);$("importFile").addEventListener("change",e=>{const f=e.target.files[0];e.target.value="";importFile(f);});
  load();
})();
}
