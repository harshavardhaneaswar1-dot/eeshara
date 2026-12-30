import { Stack } from 'expo-router';
import { File } from 'expo-file-system';
import { SymbolView } from 'expo-symbols';
import TextRecognition from '@react-native-ml-kit/text-recognition';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/ui';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { radius, spacing, type } from '@/constants/tokens';
import { useThemedColors, useThemedStyles, type ThemeColors } from '@/theme';
import { getIndexedDocumentEmbeddingSizes, indexDocumentText, listIndexedDocuments, removeIndexedDocument, type IndexedDocumentSummary } from '@/intelligence/rag/document-store';
import { indexPdfDocument, MAX_PDF_BYTES } from '@/intelligence/rag/pdf-document';

type Category='All'|'Images'|'PDFs'|'Excel'|'Documents'|'Others';
type Picked={uri:string;name:string;mimeType?:string;size?:number};
type Job={uri:string;name:string;size:number;status:'queued'|'processing'|'done'|'failed';message?:string};
const ext=(name:string)=>name.split('.').pop()?.toLowerCase()??'';
const categoryOf=(f:Picked):Category=>{const e=ext(f.name),m=f.mimeType??'';if(m.startsWith('image/')||['jpg','jpeg','png','webp','gif','bmp','heic'].includes(e))return'Images';if(e==='pdf'||m.includes('pdf'))return'PDFs';if(['xls','xlsx','xlsm','ods','csv','tsv'].includes(e))return'Excel';if(['docx','txt','md','json','xml','html','htm','log','rtf'].includes(e)||m.startsWith('text/'))return'Documents';return'Others'};
const sizeLabel=(n:number)=>!n?'—':n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(2)+' MB';
async function base64(uri:string){const a=new Uint8Array(await new File(uri).arrayBuffer());let s='';for(let i=0;i<a.length;i++)s+=String.fromCharCode(a[i]);return btoa(s)}

export default function AiDocumentsScreen(){
 const tc=useThemedColors(),styles=useThemedStyles(stylesFactory);
 const [docs,setDocs]=useState<IndexedDocumentSummary[]>([]),[sizes,setSizes]=useState<Record<string,number>>({});
 const [jobs,setJobs]=useState<Job[]>([]),[filter,setFilter]=useState<Category>('All'),[busy,setBusy]=useState(false);
 const refresh=useCallback(async()=>{const [d,s]=await Promise.all([listIndexedDocuments(),getIndexedDocumentEmbeddingSizes()]);setDocs(d);setSizes(s)},[]);
 useEffect(()=>{void refresh()},[refresh]);
 const process=useCallback(async(f:Picked)=>{
  const file=new File(f.uri),e=ext(f.name);let text='';
  if(categoryOf(f)==='PDFs'){const n=f.size??file.size??0;if(n>MAX_PDF_BYTES)throw Error('PDF exceeds the supported size limit.');return (await indexPdfDocument({name:f.name,sourceUri:f.uri,bytes:new Uint8Array(await file.arrayBuffer())})).chunkCount}
  if(categoryOf(f)==='Images'){text=(await TextRecognition.recognize(f.uri)).text??''}
  else if(['xlsx','xls','xlsm','ods'].includes(e)){const wb=XLSX.read(await base64(f.uri),{type:'base64'});text=wb.SheetNames.slice(0,20).map(n=>'# '+n+'\n'+XLSX.utils.sheet_to_csv(wb.Sheets[n])).join('\n')}
  else if(e==='docx'){const b=await base64(f.uri),buf=Uint8Array.from(atob(b),c=>c.charCodeAt(0)).buffer;text=(await mammoth.extractRawText({arrayBuffer:buf})).value}
  else if(['txt','md','json','xml','html','htm','log','csv','tsv','rtf'].includes(e)||(f.mimeType??'').startsWith('text/'))text=await file.text();
  else throw Error('No text extractor is available for this file format yet.');
  if(!text.trim())throw Error('No readable text was found.');return indexDocumentText({name:f.name,sourceUri:f.uri,text});
 },[]);
 const retry=useCallback(async(j:Job)=>{setJobs(old=>old.map(x=>x.uri===j.uri?{...x,status:'processing',message:'Retrying…'}:x));try{await process({uri:j.uri,name:j.name,size:j.size});setJobs(old=>old.map(x=>x.uri===j.uri?{...x,status:'done',message:'Added to AI'}:x));await refresh()}catch(e){setJobs(old=>old.map(x=>x.uri===j.uri?{...x,status:'failed',message:e instanceof Error?e.message:'Failed'}:x))}},[process,refresh]);
 const upload=useCallback(async()=>{if(busy)return;setBusy(true);try{const picked=await File.pickFileAsync({mimeTypes:'*/*',multipleFiles:true});if(picked.canceled)return;const files=(Array.isArray(picked.result)?picked.result:[picked.result]) as Picked[];const unique=files.filter((f,i,a)=>f?.uri&&a.findIndex(x=>x.uri===f.uri)===i);setJobs(unique.map(f=>({uri:f.uri,name:f.name??'File',size:f.size??0,status:'queued'})));let ok=0;for(const f of unique){setJobs(old=>old.map(j=>j.uri===f.uri?{...j,status:'processing',message:'Working…'}:j));try{await process(f);ok++;setJobs(old=>old.map(j=>j.uri===f.uri?{...j,status:'done',message:'Added to AI'}:j))}catch(e){setJobs(old=>old.map(j=>j.uri===f.uri?{...j,status:'failed',message:e instanceof Error?e.message:'Failed'}:j))}}await refresh();Alert.alert('Processing finished',ok+' of '+unique.length+' files added.')}catch(e){Alert.alert('Upload failed',e instanceof Error?e.message:'Please try again.')}finally{setBusy(false)}},[busy,process,refresh]);
 const shown=filter==='All'?jobs:jobs.filter(j=>categoryOf({uri:j.uri,name:j.name})===filter);
 const completed=jobs.filter(j=>j.status==='done').length,active=jobs.filter(j=>j.status==='processing').length;
 return <SafeAreaView style={styles.safe} edges={['top','bottom']}><Stack.Screen options={{headerShown:false}}/><ScreenHeader title="AI Documents"/><ScrollView contentContainerStyle={styles.content}>
  <View style={styles.hero}><SymbolView name={{ios:'sparkles',android:'auto_awesome',web:'auto_awesome'}} size={23} tintColor={tc.accent}/><Text style={styles.heroTitle}>Your AI knowledge base</Text><Text style={styles.muted}>Add files for Eeshara to search in future chats. Original files are not changed or deleted.</Text><Button label={busy?'Processing…':'Upload All'} disabled={busy} onPress={()=>void upload()}/></View>
  <View style={styles.metrics}><Metric label="Selected" value={String(jobs.length)} styles={styles}/><Metric label="Completed" value={String(completed)} styles={styles}/><Metric label="Processing" value={String(active)} styles={styles}/></View>
  <View style={styles.chips}>{(['All','Images','PDFs','Excel','Documents','Others'] as Category[]).map(c=><PressableScale key={c} onPress={()=>setFilter(c)} style={[styles.chip,filter===c&&styles.active]}><Text style={[styles.chipText,filter===c&&styles.activeText]}>{c}</Text></PressableScale>)}</View>
  <Text style={styles.heading}>Upload queue · {completed}/{jobs.length} complete</Text>
  {shown.length?shown.map(j=><View key={j.uri} style={styles.row}><View style={styles.main}><Text numberOfLines={1} style={styles.name}>{j.name}</Text><Text style={styles.muted}>Upload Size: {sizeLabel(j.size)} · {j.message??j.status}</Text></View>{j.status==='failed'?<PressableScale onPress={()=>void retry(j)}><Text style={styles.action}>Retry</Text></PressableScale>:<Text style={styles.action}>{j.status==='done'?'✓':'…'}</Text>}</View>):<Text style={styles.empty}>No files in this category.</Text>}
  <Text style={styles.heading}>Already in AI</Text>
  {!docs.length?<Text style={styles.empty}>No indexed files yet.</Text>:docs.map(d=><View key={d.id} style={styles.row}><View style={styles.main}><Text numberOfLines={1} style={styles.name}>{d.name}</Text><Text style={styles.muted}>Upload Size: {sizeLabel(new File(d.sourceUri).size||0)}</Text><Text style={styles.muted}>Embedded Size: {sizeLabel(sizes[d.sourceUri]||0)} · {d.chunkCount} sections</Text></View><PressableScale onPress={()=>Alert.alert('Remove from AI?','The original file will remain untouched.',[{text:'Cancel',style:'cancel'},{text:'Remove',style:'destructive',onPress:async()=>{await removeIndexedDocument(d.sourceUri);await refresh()}}])}><Text style={styles.action}>Remove</Text></PressableScale></View>)}
  <Text style={styles.foot}>Embedded Size counts the quantized vector payload. Unsupported file types show a clear failure and can be retried after support is added.</Text>
 </ScrollView></SafeAreaView>
}
function Metric({label,value,styles}:{label:string;value:string;styles:ReturnType<typeof stylesFactory>}){return <View style={styles.metric}><Text style={styles.metricValue}>{value}</Text><Text style={styles.muted}>{label}</Text></View>}
const stylesFactory=(c:ThemeColors)=>StyleSheet.create({
 safe:{flex:1,backgroundColor:c.bg},content:{padding:spacing.lg,paddingBottom:spacing['3xl'],gap:spacing.md},
 hero:{backgroundColor:c.surface1,borderRadius:radius.xl,padding:spacing.lg,gap:spacing.sm},heroTitle:{...type.title,color:c.text},
 muted:{...type.caption,color:c.textSecondary},metrics:{flexDirection:'row',gap:spacing.sm},metric:{flex:1,backgroundColor:c.surface1,padding:spacing.md,borderRadius:radius.lg,gap:4},metricValue:{...type.title,color:c.text},
 chips:{flexDirection:'row',flexWrap:'wrap',gap:spacing.xs},chip:{backgroundColor:c.surface1,borderRadius:radius.pill,paddingHorizontal:spacing.md,paddingVertical:spacing.sm},active:{backgroundColor:c.accent},chipText:{...type.caption,color:c.textSecondary},activeText:{color:c.onAccent},
 heading:{...type.heading,color:c.text,marginTop:spacing.sm},row:{flexDirection:'row',alignItems:'center',gap:spacing.md,backgroundColor:c.surface1,borderRadius:radius.lg,padding:spacing.md},main:{flex:1,gap:3},name:{...type.body,color:c.text},action:{...type.bodySm,color:c.accent},empty:{...type.bodySm,color:c.textSecondary,textAlign:'center',padding:spacing.lg},foot:{...type.caption,color:c.textSecondary,lineHeight:18}
});
