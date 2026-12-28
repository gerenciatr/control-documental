"use strict";
const columnas=["Acción","Tipo","Placa o cédula","Nombre conductor","Clase","Directorio","Requisito","Aviso desde","Vencimiento","Soporte","Observación","ID ficha","Placa enganchada"];
const clave=x=>normal(x).replace(/\s+/g," ");
const escapado=safe;
let propuesta=null, historialLimite=10, ocupado=false;

// Read only the workbook parts used by the import sheet, with bounded decompression.
async function partesExcel(file){
 if(file.size>10*1024*1024)throw Error("El archivo supera 10 MB.");
 const data=new Uint8Array(await file.arrayBuffer()),v=new DataView(data.buffer);
 const u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true),decoder=new TextDecoder();
 let end=data.length-22;
 while(end>=Math.max(0,data.length-65557)&&u32(end)!==0x06054b50)end--;
 if(end<0||u32(end)!==0x06054b50)throw Error("Guarda la plantilla como libro Excel .xlsx.");
 let at=u32(end+16);const entries=new Map();
 for(let i=0;i<u16(end+10);i++){
  if(u32(at)!==0x02014b50)throw Error("Libro Excel ilegible.");
  const len=u16(at+28),name=decoder.decode(data.slice(at+46,at+46+len));
  entries.set(name,{method:u16(at+10),size:u32(at+24),compressed:u32(at+20),local:u32(at+42)});
  at+=46+len+u16(at+30)+u16(at+32);
 }
 return async name=>{
  const e=entries.get(name);if(!e)return null;
  if(e.size>12*1024*1024)throw Error("Una hoja supera el tamaño admitido.");
  const start=e.local+30+u16(e.local+26)+u16(e.local+28);
  let stream=new Blob([data.subarray(start,start+e.compressed)]).stream();
  if(e.method===8)stream=stream.pipeThrough(new DecompressionStream("deflate-raw"));
  else if(e.method!==0)throw Error("Compresión de Excel incompatible.");
  const reader=stream.getReader(),chunks=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>e.size){await reader.cancel();throw Error("Archivo Excel inválido.");}chunks.push(value);}
  if(size!==e.size)throw Error("Excel incompleto.");
  const xml=new DOMParser().parseFromString(await new Blob(chunks).text(),"application/xml");
  if(xml.getElementsByTagName("parsererror").length)throw Error("Excel dañado.");
  return xml;
 };
}
const nodes=(root,name)=>Array.from(root.getElementsByTagNameNS("*",name));
async function leerExcel(file){
 const part=await partesExcel(file),book=await part("xl/workbook.xml"),rels=await part("xl/_rels/workbook.xml.rels");
 if(!book||!rels)throw Error("Usa la plantilla de Agrotrans.");
 const sheet=nodes(book,"sheet").find(s=>s.getAttribute("name")==="Carga");
 if(!sheet)throw Error("Falta la hoja Carga.");
 const rel=nodes(rels,"Relationship").find(r=>r.getAttribute("Id")===sheet.getAttribute("r:id"));
 const path=rel?.getAttribute("Target");if(!path)throw Error("Hoja Carga inválida.");
 const xml=await part(new URL(path,"https://excel.invalid/xl/workbook.xml").pathname.slice(1));
 if(!xml)throw Error("No se encontró el contenido de Carga.");
 const strings=await part("xl/sharedStrings.xml");
 const values=strings?nodes(strings,"si").map(si=>nodes(si,"t").map(n=>n.textContent).join("")):[];
 const rows=nodes(xml,"row").map(row=>{
  const cells=Array(columnas.length).fill("");
  for(const c of nodes(row,"c")){
   const col=c.getAttribute("r").match(/^[A-Z]+/)[0];let idx=0;
   for(const ch of col)idx=idx*26+ch.charCodeAt(0)-64;
   if(nodes(c,"f").length)throw Error("Fila "+row.getAttribute("r")+": reemplaza las fórmulas por valores.");
   const raw=nodes(c,"v")[0]?.textContent||"",type=c.getAttribute("t");
   const val=type==="s"?values[Number(raw)]:type==="inlineStr"?nodes(c,"t").map(n=>n.textContent).join(""):raw;
   if(idx>columnas.length&&val)throw Error("Hay datos fuera de las columnas de la plantilla.");
   if(idx<=columnas.length)cells[idx-1]=String(val??"").trim();
  }
  return {n:Number(row.getAttribute("r")),cells};
 }).filter(r=>r.cells.some(Boolean));
 const cab=rows[0]?.cells.map(clave)||[];
 const actual=columnas.filter(v=>v!=="Aviso desde");
 if(actual.every((v,i)=>cab[i]===clave(v))&&!cab[actual.length]){
  for(const r of rows.slice(1)){if(r.cells[actual.length])throw Error("Fila "+r.n+" · Datos fuera de las columnas.");r.cells.splice(7,0,"");}
 }else if(!columnas.every((v,i)=>cab[i]===clave(v)))throw Error("Conserva los encabezados originales de Carga.");
 const offset1904=["true","1"].includes(nodes(book,"workbookPr")[0]?.getAttribute("date1904"));
 return {lines:rows.slice(1),offset1904};
}
function fechaCarga(v,offset){
 if(!v)return "";
 if(["pendiente","na","n/a","no aplica"].includes(clave(v)))return clave(v)==="pendiente"?"PENDIENTE":"NA";
 let s=v;
 if(/^\d{1,5}$/.test(v)){const d=new Date(Date.UTC(offset?1904:1899,offset?0:11,offset?1:30)+Number(v)*86400000);s=d.toISOString().slice(0,10);}
 const m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);if(m)s=m[3]+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0");
 if(!iso(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)throw Error("Fecha inválida: "+v);
 return s;
}
function preparar(lines,offset,base){
 if(!lines.length||lines.length>5000)throw Error("Carga entre 1 y 5.000 filas.");
 const grupos=new Map(),resumen=[];
 for(const {cells,n} of lines){
 try{
 const [action,type,key,name,clase,dir,req,notice,expiry,support,note,id,remolque]=cells;
 const tipo=clave(type),crear=clave(action)==="crear",llave=key.toUpperCase();
 if(!["crear","actualizar"].includes(clave(action))||!["vehiculo","conductor"].includes(tipo))throw Error("Selecciona acción y tipo.");
 if(crear&&id)throw Error("Deja ID ficha vacío para crear.");
 if(!llave&&!id)throw Error("Falta placa, cédula o ID ficha.");
 if(tipo==="conductor"&&key&&!/^\d+$/.test(key))throw Error("Escribe la cédula sin puntos.");
 if(tipo==="vehiculo"&&name||tipo==="conductor"&&remolque)throw Error("Revisa las columnas de conductor y vehículo.");
 const matches=base.filter(r=>r.tipo===tipo&&(id?r.id===id:clave(tipo==="vehiculo"?r.nombre:r.referencia)===clave(key)));
 if(crear&&matches.length)throw Error("Ya existe. Usa Actualizar.");
 if(!crear&&matches.length!==1)throw Error(matches.length?"Identidad duplicada. Usa el ID de la ficha.":"No se encontró la ficha.");
 const old=matches[0];
 if(id&&key&&clave(tipo==="vehiculo"?old.nombre:old.referencia)!==clave(key))throw Error("El ID y la identificación no coinciden.");
 const groupKey=old?.id||tipo+"|"+llave;
 if(!grupos.has(groupKey)){
  const datos=old?structuredClone(old):completarFicha({id:crypto.randomUUID(),tipo,nombre:tipo==="vehiculo"?llave:"",referencia:tipo==="conductor"?key:"",clase:"",retirado:false,documentos:[]});
  grupos.set(groupKey,{datos,esperada:old?.revision??null,old,docs:new Set(),meta:new Map(),lines:[]});
 }
 const g=grupos.get(groupKey),r=g.datos,changes=[];
 function set(obj,k,v,label){if(obj[k]!==v){changes.push(label+": "+(obj[k]||"—")+" → "+(v===false?"Activo":v===true?"Retirado":v||"—"));obj[k]=v;}}
 function meta(k,v,label){if(v==="")return;if(g.meta.has(k)&&g.meta.get(k)!==v)throw Error("Valores distintos para "+label+" en la misma ficha.");g.meta.set(k,v);set(r,k,v,label);}
 meta("nombre",name,"Nombre");meta("clase",clase,"Clase");meta("referencia",remolque,"Remolque");
 if(dir){if(!["activo","retirado"].includes(clave(dir)))throw Error("Directorio inválido.");meta("retirado",clave(dir)==="retirado","Directorio");}
 if(!req&&[expiry,support,note].some(Boolean))throw Error("Selecciona el requisito.");
 if(req){
  const requisito=tipo==="conductor"&&esTrasiego(req)?trasiego:tipo==="vehiculo"&&esPolizaH(req)?polizaH:req;
  const d=r.documentos.find(d=>[d.nombre,exigencia[tipo][d.nombre]].some(v=>v&&clave(v)===clave(requisito)));
  if(!d)throw Error("Requisito desconocido para esta matriz: "+req);
  if(g.docs.has(d.nombre))throw Error("El requisito aparece dos veces en la misma ficha.");g.docs.add(d.nombre);
  if(expiry)set(d,"vence",fechaCarga(expiry,offset),"Vencimiento");
  if((support||note)&&!exigencia[tipo][d.nombre])throw Error("Este requisito solo maneja fechas.");
  if(support){const val=comprobaciones.find(x=>clave(x)===clave(support));if(!val)throw Error("Estado de soporte inválido.");set(d,"soporte",val,"Soporte");}
  if(note)set(d,"nota",note,"Observación");
 }
 g.lines.push(n);
 if(changes.length||crear)resumen.push({n,accion:action,ident:key||r.nombre,req,cambios:changes.join(" · ")||(crear?"Alta":"")});
 }catch(err){throw Error("Fila "+n+" · "+err.message);}
 }
 const ops=[];
 for(const g of grupos.values()){
  if(!g.datos.nombre.trim())throw Error("Fila "+g.lines[0]+" · Falta el nombre del conductor.");
  if(!g.old||JSON.stringify(g.old)!==JSON.stringify(g.datos))ops.push({datos:g.datos,esperada:g.esperada});
 }
 if(ops.length>500)throw Error("Máximo 500 fichas por carga.");
 return {ops,resumen};
}
function resetVista(){propuesta=null;$("prevCarga").replaceChildren();$("aplicar").hidden=true;$("resultadoCarga").textContent="";}
function limpiarCarga(){resetVista();$("histCarga").replaceChildren();$("archivoExcel").value="";$("carga").close();}
function informar(s){$("resultadoCarga").textContent=s;}
async function accionCarga(fn){
 if(ocupado)return;ocupado=true;
 for(const id of ["prever","aplicar","finCarga","archivoExcel","masHist"])$(id).disabled=true;
 try{await fn();}catch(e){informar(e.message);}finally{ocupado=false;for(const id of ["prever","aplicar","finCarga","archivoExcel","masHist"])$(id).disabled=false;}
}
async function historial(){
 try{await leerHistorial();}catch(e){
  $("masHist").hidden=true;
  $("histCarga").textContent="No se pudo cargar el historial. "+e.message;
 }
}
async function leerHistorial(){
 const lotes=await api("/rest/v1/agro_cargas?select=id,archivo,fecha&order=fecha.desc,id.desc&limit="+(historialLimite+1));
 $("masHist").hidden=lotes.length<=historialLimite;
 $("histCarga").innerHTML=lotes.slice(0,historialLimite).map(l=>'<details data-lote="'+safe(l.id)+'"><summary>'+safe(l.archivo)+' · '+safe(new Date(l.fecha).toLocaleString("es-CO",{timeZone:"America/Bogota"}))+'</summary><div></div></details>').join("")||"<p>Aún no hay importaciones.</p>";
 for(const el of $("histCarga").querySelectorAll("details"))el.ontoggle=async()=>{
  if(!el.open)return;
  try{
   const cambios=await api("/rest/v1/agro_cambios?select=ficha,nombre,revertido,posterior->>tipo&lote=eq."+encodeURIComponent(el.dataset.lote)+"&order=nombre,ficha");
   const activos=cambios.filter(c=>!c.revertido);
   el.querySelector("div").innerHTML=(activos.length?'<button data-undo="">Deshacer toda la carga pendiente ('+activos.length+')</button>':'<p>Carga deshecha</p>')+cambios.map(c=>'<p>'+safe(c.nombre)+' · '+safe(c.tipo||"")+' · '+safe(c.ficha.slice(0,8))+' '+(c.revertido?"Deshecha":'<button data-undo="'+safe(c.ficha)+'">Deshacer esta ficha</button>')+'</p>').join("");
  }catch(e){el.querySelector("div").textContent="No se pudo leer esta carga. "+e.message;}
 };
}
$("histCarga").onclick=e=>{
 const b=e.target.closest("[data-undo]");if(!b||ocupado)return;
 const el=b.closest("details"),id=b.dataset.undo;
 const etiqueta=id?b.parentElement.textContent.replace("Deshacer esta ficha","").trim():el.querySelector("summary").textContent;
 if(!confirm("¿Deshacer "+etiqueta+"? Las fichas creadas se eliminarán y las actualizadas recuperarán sus valores anteriores."))return;
 accionCarga(async()=>{
  const n=await api("/rest/v1/rpc/agro_deshacer",{method:"POST",body:JSON.stringify({p_lote:el.dataset.lote,p_ficha:id||null})});
  resetVista();informar(n+" fichas revertidas.");await load();await historial();
 });
};
$("masHist").onclick=()=>accionCarga(async()=>{historialLimite+=10;await historial();});
$("cargas").onclick=()=>{resetVista();$("archivoExcel").value="";historialLimite=10;$("carga").showModal();accionCarga(historial);};
$("carga").oncancel=e=>{if(ocupado)e.preventDefault();};
$("finCarga").onclick=()=>{limpiarCarga();};
$("archivoExcel").onchange=resetVista;
$("prever").onclick=()=>accionCarga(async()=>{
 resetVista();const file=$("archivoExcel").files[0];if(!file)throw Error("Selecciona el Excel.");
 const {lines,offset1904}=await leerExcel(file);
 await load();
 const {ops,resumen}=preparar(lines,offset1904,rows);
 if(!ops.length){informar("El archivo no contiene cambios.");return;}
 propuesta={p_lote:crypto.randomUUID(),p_archivo:file.name,p_filas:ops};
 const altas=ops.filter(op=>op.esperada===null).length;
 informar(altas+" fichas nuevas · "+(ops.length-altas)+" fichas por actualizar.");
 $("prevCarga").innerHTML='<div class="scroll"><table><thead><tr><th>Fila</th><th>Ficha</th><th>Requisito</th><th>Cambio</th></tr></thead><tbody>'+resumen.map(r=>'<tr><td>'+r.n+'</td><td>'+safe(r.ident)+'</td><td>'+safe(r.req)+'</td><td>'+safe(r.cambios)+'</td></tr>').join("")+'</tbody></table></div>';
 $("aplicar").hidden=false;
});
$("aplicar").onclick=()=>accionCarga(async()=>{
 if(!propuesta)return;
 await api("/rest/v1/rpc/agro_importar",{method:"POST",body:JSON.stringify(propuesta)});
 resetVista();informar("Importación registrada. Puedes deshacerla desde el historial.");await load();await historial();
});
