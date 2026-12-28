"use strict";
const $=id=>document.getElementById(id);
const states=["Vencido","Vence hoy","Por vencer","Pendiente","Por revisar","Normal","No aplica","Sin dato"];
const normal=s=>String(s).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
const safe=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const day=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Bogota",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const iso=s=>/^\d{4}-\d{2}-\d{2}$/.test(s);
const display=s=>iso(s)?s.split("-").reverse().join("/"):(s||"—");
const na=s=>["na","n/a","no aplica"].includes(normal(s));
function fechaValida(s){
 if(!iso(s))return false;
 const date=new Date(s+"T00:00:00Z");
 return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===s;
}
function inicioAlerta(vence){
 const [y,m,d]=vence.split("-").map(Number);
 const limite=new Date(Date.UTC(y,m-2,0));
 limite.setUTCDate(Math.min(d,limite.getUTCDate()));
 return limite.toISOString().slice(0,10);
}
function status(d,today=day()){
 if(fechaValida(d.vence)){
  if(d.vence<today)return 0;
  if(d.vence===today)return 1;
  return today>=inicioAlerta(d.vence)?2:5;
 }
 if(!d.vence)return 7;
 if(na(d.vence))return 6;
 return normal(d.vence)==="pendiente"?3:4;
}
function issue(d){return status(d)===4;}
let session=null, rows=[],selected=null,editing=null,page=0;
const perPage=30, form=$("formEdit"), fields=form.elements;
function signout(){if(typeof limpiarCarga==="function")limpiarCarga();session=null;rows=[];selected=null;editing=null;$("lista").replaceChildren();$("detalle").replaceChildren();$("campos").replaceChildren();$("info").textContent="";$("nombreFicha").textContent="";for(const id of ["editor","ficha"])$(id).close();$("panel").hidden=$("salir").hidden=true;$("acceso").hidden=false;$("mensaje").textContent="";}
async function api(path,options={}){
 const response=await fetch(config.url.replace(/\/$/,"")+path,{...options,headers:{apikey:config.key,...(session?{Authorization:"Bearer "+session.access_token}:{}),"Content-Type":"application/json",...options.headers}});
 if(response.status===401&&session){signout();throw Error("La sesión terminó. Vuelve a ingresar.");}
 if(!response.ok){if(/^\/rest\/v1\/(agro_cargas|agro_cambios|rpc\/agro_)/.test(path)){
  const data=await response.json().catch(()=>({}));const code=data.code||"HTTP "+response.status;
  const ayuda=["PGRST205","PGRST202","42P01","42883"].includes(code)?"Ejecuta 04_importaciones.sql en el proyecto de Agrotrans. ":code==="42501"?"Revisa los permisos del módulo de importaciones en tu proyecto. ":"";
  throw Error(ayuda+"["+code+"] "+(data.message||"No se pudo completar la consulta."));
 }if(response.status===409)throw Error("Ya existe esa placa.");throw Error(path.startsWith("/auth")?"Revisa tu correo y contraseña.":"Supabase rechazó la operación. Verifica la conexión y los permisos.");}
 return response.status===204?null:response.json();
}
const comprobaciones=["Sin verificar","Cumple","No cumple","Pendiente","No aplica"];
const trasiego="TRASIEGO DE FLUIDOS/HIDROCARBUROS";
function esTrasiego(nombre){
 return [normal(trasiego),"trasiego de fluidos","trasiego de hidrocarburos"].includes(normal(nombre).replace(/\s+/g," ").replace(/\s*\/\s*/g,"/"));
}
const polizaH="POLIZA HIDROCARBUROS";
function esPolizaH(nombre){
 const valor=normal(nombre).replace(/\s+/g," ").replace(/\s*\/\s*/g,"/");
 return valor===normal(polizaH)||valor==="poliza todo riesgo/hidrocarburos";
}
function unificarDocumento(docs,coincide,nombre){
 const previos=docs.filter(d=>coincide(d.nombre));
 if(!previos.length)return docs;
 const peso=d=>fechaValida(d.vence)?2:d.vence?1:0;
 const [principal,...otros]=previos.slice().sort((a,b)=>peso(b)-peso(a)||(peso(a)===2?b.vence.localeCompare(a.vence):0));
 const unico={...principal,nombre};
 const notas=new Set([principal.nota].filter(Boolean));
 for(const d of otros){
  const distinto=d.vence&&d.vence!==principal.vence;
  const soporte=d.soporte&&d.soporte!=="Sin verificar";
  if(!distinto&&soporte&&(!unico.soporte||unico.soporte==="Sin verificar"))unico.soporte=d.soporte;
  const extra=[distinto&&display(d.vence),soporte&&(distinto||d.soporte!==unico.soporte)&&d.soporte,d.nota&&d.nota!==principal.nota&&d.nota].filter(Boolean);
  if(extra.length)notas.add(d.nombre+" · "+extra.join(" · "));
 }
 if(notas.size)unico.nota=[...notas].join(" | ");
 return docs.flatMap(d=>d===previos[0]?[unico]:coincide(d.nombre)?[]:[d]);
}
function completarFicha(r){
 let docs=r.documentos;
 if(r.tipo==="vehiculo")docs=unificarDocumento(docs,esPolizaH,polizaH);
 if(r.tipo==="conductor"){
  docs=unificarDocumento(docs,esTrasiego,trasiego);
  const general="EXAMEN MEDICO OCUPACIONAL";
  const base=normal(general);
  const ingreso=docs.find(d=>normal(d.nombre)===base+" de ingreso");
  const anterior=docs.find(d=>normal(d.nombre)===base);
  const quitar=new Set(["examen ocupacional de egreso",base+" de egreso",base+" de ingreso",base+" periodico","carta de recomendaciones medico ocupacionales"]);
  docs=docs.filter(d=>!quitar.has(normal(d.nombre)));
  if(anterior||ingreso){
   const examen={...ingreso,...anterior,nombre:general};
   if(!anterior?.vence&&ingreso?.vence)examen.vence=ingreso.vence;
   if(!anterior?.vence||!ingreso?.vence||anterior.vence===ingreso.vence){
    if((!anterior?.soporte||anterior.soporte==="Sin verificar")&&ingreso?.soporte)examen.soporte=ingreso.soporte;
    if(!anterior?.nota&&ingreso?.nota)examen.nota=ingreso.nota;
   }else{
    examen.soporte=anterior.soporte||"Sin verificar";
    examen.nota=anterior.nota||"";
   }
   docs=anterior?docs.map(d=>d===anterior?examen:d):docs.concat(examen);
  }
 }
 const nombres=new Set(docs.map(d=>normal(d.nombre)));
 const nuevos=catalogo[r.tipo].filter(n=>!nombres.has(normal(n))).map(nombre=>({nombre,aviso:"",vence:""}));
 return {...r,documentos:docs.concat(nuevos)};
}
function faltaSoporte(d){return d.soporte==="No cumple"||d.soporte==="Pendiente";}
function textoSoporte(d,tipo){
 if(!exigencia[tipo][d.nombre])return "";
 return '<strong>'+safe(d.soporte||"Sin verificar")+'</strong>'+(d.nota?'<br>'+safe(d.nota):'');
}
function listaReferencia(tipo){
 const grupos=Object.entries(listasServicio).filter(([k])=>tipo==="vehiculo"?k.startsWith("Vehículo"):!k.startsWith("Vehículo"));
 const variantes=tipo==="conductor"?'<details><summary>Variantes en las fichas individuales</summary><p>Algunas fichas especifican hoja de vida firmada y seguridad social con comprobante de nómina. Registra el detalle que corresponda en la observación del soporte.</p></details>':"";
 return variantes+grupos.map(([k,items])=>'<details><summary>'+safe(k)+' · '+items.length+' requisitos</summary><ol>'+items.map(n=>'<li>'+safe(n)+'</li>').join('')+'</ol></details>').join('');
}
async function load(){
 let all=[];
 for(let offset=0;;offset+=200){const batch=await api("/rest/v1/agro_fichas?select=*&order=id&limit=200&offset="+offset);all=all.concat(batch);if(batch.length<200)break;}
 rows=all.map(completarFicha);render();
}
$("login").onsubmit=async e=>{
 e.preventDefault();const b=e.target.querySelector("button");b.disabled=true;$("mensaje").textContent="";
 try{if(!/^https:\/\//.test(config.url)||config.key.startsWith("PEGA"))throw Error("Completa config.js con los datos públicos de tu proyecto Supabase.");
 session=await api("/auth/v1/token?grant_type=password",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});
 if(session.user?.app_metadata?.agrotrans!=="admin")throw Error("Este usuario aún no tiene acceso a Agrotrans.");
 await load();e.target.reset();$("acceso").hidden=true;$("panel").hidden=$("salir").hidden=false;
 }catch(err){signout();$("mensaje").textContent=err.message;}finally{b.disabled=false;}
};
$("salir").onclick=async()=>{try{await api("/auth/v1/logout",{method:"POST"});}catch{}finally{signout();}};
$("recargar").onclick=()=>load().catch(e=>$("mensaje").textContent=e.message);
const filter=$("estado");
filter.innerHTML='<option value="todos">Todas las fichas</option><option value="alertas">Con alertas</option><option value="soporte">Con soporte pendiente o incumplido</option><option value="verificar">Con soporte sin verificar</option>'+states.map((s,i)=>'<option value="'+i+'">'+s+'</option>').join('');

function render(){
 const today=day(), query=normal($("buscar").value), type=$("tipo").value;
 const group=rows.filter(r=>(!type||r.tipo===type)&&String(r.retirado)===$("activo").value&&normal([r.nombre,r.referencia,r.clase].join(" ")).replace(/\s+/g," ").includes(query.replace(/\s+/g," ")));
 const profiles=group.map(r=>({r, statuses:r.documentos.map(d=>status(d,today))}));
 $("hoy").textContent="AGROTRANS  /  "+display(today);
 const cards=[[0,"Con vencidos","#ae5447"],[1,"Con vencimiento hoy","#cd8045"],[2,"Con próximos a vencer","#b59b38"],[3,"Con pendientes","#9876a7"]];
 $("cards").innerHTML=cards.map(([i,label,color])=>'<button data-status="'+i+'" aria-pressed="'+(filter.value===String(i))+'" style="--tone:'+color+'">'+label+'<strong>'+profiles.filter(p=>p.statuses.includes(i)).length+'</strong></button>').join('');
 const visible=profiles.filter(({r,statuses})=>filter.value==="todos"||(filter.value==="soporte"?r.documentos.some(faltaSoporte):filter.value==="verificar"?r.documentos.some(d=>exigencia[r.tipo][d.nombre]&&(!d.soporte||d.soporte==="Sin verificar")):filter.value==="alertas"?r.documentos.some((d,i)=>statuses[i]<=4||faltaSoporte(d)):statuses.includes(Number(filter.value)))).sort((a,b)=>a.r.nombre.localeCompare(b.r.nombre,"es")||a.r.id.localeCompare(b.r.id));
 const pages=Math.max(1,Math.ceil(visible.length/perPage));
 page=Math.min(page,pages-1);
 $("lista").innerHTML=visible.slice(page*perPage,(page+1)*perPage).map(({r,statuses})=>{
  const alerts=r.documentos.filter((d,i)=>statuses[i]<=4||faltaSoporte(d)).length;
  const kind=r.tipo==="vehiculo"?"Vehículo":"Conductor";
  return '<button type="button" class="perfil" data-id="'+safe(r.id)+'"><small>'+kind+'</small><strong>'+safe(r.nombre)+'</strong><span>'+safe(r.clase||"Sin tipo")+'</span><span class="piePerfil">'+(alerts?alerts+(alerts===1?' alerta':' alertas'):'Sin alertas')+' <b>Abrir ficha →</b></span></button>';
 }).join('')||'<p>Sin fichas para estos filtros.</p>';
 $("cuenta").textContent=visible.length+(visible.length===1?" ficha":" fichas")+" · Página "+(page+1)+" de "+pages;
 $("prev").disabled=!page;$("next").disabled=page+1>=pages;
}
const tag=s=>'<span class="tag s'+s+'">'+states[s]+'</span>';
for(const id of ["tipo","activo","estado","buscar"])$(id).oninput=()=>{page=0;render();};
$("cards").onclick=e=>{const b=e.target.closest("[data-status]");if(b){filter.value=b.dataset.status;page=0;render();}};
$("prev").onclick=()=>{page--;render();};$("next").onclick=()=>{page++;render();};
$("lista").onclick=e=>{const b=e.target.closest("[data-id]");if(b)detail(rows.find(r=>r.id===b.dataset.id));};
function detail(r){
 selected=r;$("nombreFicha").textContent=r.nombre;$("subtitulo").textContent=(r.tipo==="vehiculo"?"VEHÍCULO":"CONDUCTOR")+" / "+(r.retirado?"RETIRADO":"ACTIVO");
 $("info").textContent=(r.tipo==="vehiculo"?"Placa enganchada":"Cédula")+" · "+(r.referencia||"Sin dato")+"　 |　 "+(r.clase||"Sin tipo");
 $("detalle").innerHTML='<div class="scroll"><table><thead><tr><th>Requisito</th><th>Vencimiento</th><th>Estado de fecha</th><th>Soporte documental</th></tr></thead><tbody>'+r.documentos.map(d=>'<tr><td>'+safe(exigencia[r.tipo][d.nombre]||d.nombre)+(issue(d)?'<br><small class="note">Revisar fecha de origen</small>':'')+'</td><td>'+safe(display(d.vence))+'</td><td>'+tag(status(d))+'</td><td>'+textoSoporte(d,r.tipo)+'</td></tr>').join('')+'</tbody></table></div><h3>Listas de referencia</h3>'+listaReferencia(r.tipo);
 const ident=document.createElement("small");ident.textContent="ID de importación · "+r.id;$("info").append(document.createElement("br"),ident);
 if(!$("ficha").open)$("ficha").showModal();
}
function informeImprimible(r){
 const hoy=day();
 const vehiculo=r.tipo==="vehiculo";
 const titulo=vehiculo?"Ficha de vehículo":"Ficha de conductor";
 const total=r.documentos.length;
 const alertas=r.documentos.filter(d=>status(d,hoy)<=4||faltaSoporte(d)).length;
 const filas=r.documentos.map(d=>{
  const estado=status(d,hoy);
  const nota=issue(d)?'<small>Revisar fecha de origen</small>':'';
  return '<tr><td class="requisito">'+safe(exigencia[r.tipo][d.nombre]||d.nombre)+nota+'</td><td>'+safe(display(d.vence))+'</td><td><span class="estado e'+estado+'">'+states[estado]+'</span></td><td>'+ (textoSoporte(d,r.tipo)||'—')+'</td></tr>';
 }).join("");
 return `<!doctype html><html lang="es-CO"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${safe(titulo)} · ${safe(r.nombre)} · Agrotrans</title>
 <style>
 @page{size:auto;margin:14mm 12mm}*{box-sizing:border-box}body{max-width:940px;margin:24px auto;padding:0 16px;color:#172e29;font:10pt/1.38 Arial,sans-serif}
 nav{display:flex;justify-content:flex-end;gap:10px;margin-bottom:20px}button{cursor:pointer;padding:9px 16px;background:#18483c;color:#fff;border:0;border-radius:6px}
 article{border-top:4px solid #245747;padding-top:12px}header{border-bottom:1px solid #b6c5bc;padding-bottom:12px;margin-bottom:12px}
 .marca{font-weight:bold;letter-spacing:.12em}.fecha{float:right}.tipo{margin:16px 0 0;font-size:10pt}h1{font-size:22pt;line-height:1.12;margin:3px 0 10px;overflow-wrap:anywhere}.datos{margin:4px 0}.resumen{margin:8px 0 12px;font-size:11pt}
 table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:9pt}thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}
 td,th{text-align:left;vertical-align:top;padding:6px;border-bottom:1px solid #c6d2cb;overflow-wrap:anywhere}
 th{font-size:8.5pt;background:#edf2ef;border-top:1px solid #9aac9f}.identidad{background:white;border:0;padding:5px 0 7px;color:#344f44}.requisito{font-weight:600}
 small{display:block;font-weight:400}.estado{font-weight:bold}.e0{color:#882f25}.e1,.e2{color:#775015}.e5{color:#245f32}
 @media print{nav{display:none}body{margin:0;padding:0;max-width:none}article{border-top-width:2px}thead th{break-inside:avoid}}
 </style></head><body><nav><button type="button" id="papel">Imprimir o guardar PDF</button></nav><article><header>
 <span class="marca">AGROTRANS</span><span class="fecha">Fecha del informe · ${display(hoy)}</span>
 <p class="tipo">${titulo}</p><h1>${safe(r.nombre)}</h1>
 <p class="datos"><b>${vehiculo?"Placa enganchada":"Cédula"}</b> · ${safe(r.referencia||"Sin dato")} &nbsp; | &nbsp; <b>${vehiculo?"Tipo de vehículo":"Categoría de licencia"}</b> · ${safe(r.clase||"Sin dato")}</p>
 <p class="datos"><b>Directorio</b> · ${r.retirado?"Retirado":"Activo"}</p></header>
 <p class="resumen"><b>${total} requisitos</b> · ${alertas} con alerta</p>
 <table><colgroup><col style="width:40%"><col style="width:17%"><col style="width:18%"><col style="width:25%"></colgroup><thead>
 <tr><th colspan="4" class="identidad">${vehiculo?"Placa":"Conductor"} · ${safe(r.nombre)}</th></tr>
 <tr><th>Requisito</th><th>Vencimiento</th><th>Estado de fecha</th><th>Soporte y observación</th></tr></thead><tbody>${filas}</tbody></table></article></body></html>`;
}
function imprimirFicha(){
 if(!selected)return;
 const vista=window.open("","_blank");
 if(!vista){window.alert("Permite abrir la vista de impresión en tu navegador y vuelve a pulsar Imprimir ficha.");return;}
 vista.opener=null;
 vista.document.open();
 vista.document.write(informeImprimible(selected));
 vista.document.close();
 vista.document.getElementById("papel").onclick=()=>vista.print();
 vista.focus();
 vista.print();
}

$("cerrar").onclick=()=>$("ficha").close();$("imprimir").onclick=imprimirFicha;
$("whatsapp").onclick=()=>{const lines=selected.documentos.filter(d=>status(d)<=4||faltaSoporte(d)).map(d=>[d.nombre,...(status(d)<=4?[states[status(d)],display(d.vence)]:[]),...(faltaSoporte(d)?["Soporte: "+d.soporte]:[])].join(" · "));window.open("https://wa.me/?text="+encodeURIComponent(["Agrotrans | "+selected.nombre,display(day()),...lines.length?lines:["Sin alertas."]].join("\n")),"_blank","noopener,noreferrer");};
function buildDocs(){
 const t=fields.tipo.value;
 $("nomlabel").htmlFor="enombre";$("reflabel").htmlFor="eref";$("nomlabel").textContent=t==="vehiculo"?"Placa":"Nombre completo";$("reflabel").textContent=t==="vehiculo"?"Placa enganchada":"Cédula";
 const docs=editing?.documentos||catalogo[t].map(nombre=>({nombre,aviso:"",vence:""}));
 $("campos").innerHTML=docs.map((d,i)=>{
 const mode=fechaValida(d.vence)?"fecha":!d.vence?"vacio":na(d.vence)?"na":normal(d.vence)==="pendiente"?"pend":"original";
 return '<div class="doc" data-doc="'+i+'" data-busca="'+safe(normal(d.nombre+' '+(exigencia[t][d.nombre]||'')))+'"><strong>'+safe(exigencia[t][d.nombre]||d.nombre)+'</strong><span class="estadoEdit"></span><section><label>Registro<select class="mode">'+[["fecha","Con fecha"],["pend","Pendiente"],["na","No aplica"],["vacio","Sin dato"],...(editing?[["original","Conservar original"]]:[])].map(([v,l])=>'<option value="'+v+'" '+(mode===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label><label>Vence el<input type="date" class="vence" value="'+(iso(d.vence)?d.vence:"")+'"></label></section>'+(exigencia[t][d.nombre]?'<section class="soportes"><label>Soporte documental<select class="soporte">'+comprobaciones.map(v=>'<option '+(v===(d.soporte||"Sin verificar")?'selected':'')+'>'+v+'</option>').join('')+'</select></label><label>Observación del soporte<input class="nota" value="'+safe(d.nota||"")+'"></label></section>':'')+(editing?'<small>Original · '+safe(display(d.vence))+'</small>':'')+'</div>';
 }).join('');
 for(const el of $("campos").children) toggle(el);
 $("buscarDoc").value="";filtrarDocumentos();
}
function valorEditado(el){
 const modo=el.querySelector(".mode").value;
 if(modo==="original")return editing.documentos[Number(el.dataset.doc)].vence;
 if(modo==="fecha")return el.querySelector(".vence").value;
 return {pend:"PENDIENTE",na:"NA",vacio:""}[modo];
}
function toggle(el){
 const campo=el.querySelector(".vence"),dated=el.querySelector(".mode").value==="fecha";
 campo.disabled=!dated;campo.required=dated;
 const code=status({vence:valorEditado(el)});
 el.dataset.estado=String(code);el.querySelector(".estadoEdit").innerHTML=tag(code);
}
function filtrarDocumentos(){
 const palabras=normal($("buscarDoc").value).split(/\s+/).filter(Boolean);
 let visibles=0;
 for(const el of $("campos").children){
  el.hidden=!palabras.every(p=>el.dataset.busca.includes(p));
  if(!el.hidden)visibles++;
 }
 $("totalDocs").textContent=visibles?visibles+" de "+$("campos").children.length+" requisitos":"Sin coincidencias";
}
$("buscarDoc").oninput=filtrarDocumentos;
$("buscarDoc").onkeydown=e=>{if(e.key==="Enter")e.preventDefault();};
$("campos").oninput=$("campos").onchange=e=>{if(e.target.matches(".mode,.vence"))toggle(e.target.closest(".doc"));};
$("campos").addEventListener("invalid",e=>{
 if(e.target.closest(".doc")?.hidden){$("buscarDoc").value="";filtrarDocumentos();}
},true);
function edit(r){editing=r;form.reset();fields.tipo.disabled=!!r;fields.tipo.value=r?.tipo||$("tipo").value||"vehiculo";fields.nombre.value=r?.nombre||"";fields.clase.value=r?.clase||"";fields.referencia.value=r?.referencia||"";fields.retirado.value=String(r?.retirado||false);$("editTitulo").textContent=r?"Editar ficha":"Nueva ficha";$("err").textContent="";buildDocs();$("editor").showModal();if(r)$("buscarDoc").focus();}
fields.tipo.onchange=buildDocs;$("nuevo").onclick=()=>edit(null);$("editar").onclick=()=>edit(selected);$("cancelar").onclick=()=>$("editor").close();
form.onsubmit=async e=>{
 e.preventDefault();const button=form.querySelector(".primary");button.disabled=true;
 try{const tipo=fields.tipo.value;const documentos=Array.from($("campos").children,(el,i)=>{
 const mode=el.querySelector(".mode").value,nombre=editing?.documentos[i].nombre||catalogo[tipo][i];
 const soporte=el.querySelector(".soporte");
 const datos=soporte?{soporte:soporte.value,nota:el.querySelector(".nota").value.trim()}:{};
 const original=editing?.documentos[i];
 const vence=valorEditado(el);
 const same=original&&((mode==="na"&&na(original.vence))||(mode==="pend"&&normal(original.vence)==="pendiente")||original.vence===vence);
 return {...original,nombre,vence:same?original.vence:vence,...datos};
 });
 const nombre=fields.nombre.value.trim();if(!nombre)throw Error("Escribe la placa o el nombre.");
 const payload={tipo,nombre:tipo==="vehiculo"?nombre.toUpperCase():nombre,referencia:fields.referencia.value.trim(),clase:fields.clase.value.trim(),retirado:fields.retirado.value==="true",documentos,revision:editing?editing.revision+1:1};
 const path="/rest/v1/agro_fichas"+(editing?"?id=eq."+editing.id+"&revision=eq."+editing.revision:"");
 const result=await api(path,{method:editing?"PATCH":"POST",headers:{Prefer:"return=representation"},body:JSON.stringify(payload)});
 if(!result.length)throw Error("Otra persona actualizó esta ficha. Cierra la edición y pulsa Actualizar antes de editar de nuevo.");
 const saved=result[0];rows=rows.filter(r=>r.id!==saved.id).concat(saved);render();$("editor").close();detail(saved);
 }catch(err){$("err").textContent=err.message;}finally{button.disabled=false;}
};
