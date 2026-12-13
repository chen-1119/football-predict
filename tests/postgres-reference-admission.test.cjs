'use strict';
const {test,after}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {createPostgresGenerationSource,readPostgresReferenceSnapshot:read}=require('../scripts/postgresGenerationSource.cjs');
const {readGenerationSelectedObject}=require('../server/dataGenerationStore.cjs');
const {commitCurrentDataGeneration}=require('../server/dataGenerationBundle.cjs');
const {buildPublicReferenceArchive,buildPublicReferenceIndex,SOURCE_ID,INDEX_ID,INDEX_PREFIX}=require('../server/publicReferenceArchive.cjs');
const {fixture,trust,auditAt}=require('../scripts/verifyPublicReferencePairs.cjs');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'football-pg-reference-'));let count=0;
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const payload=fixtures=>({updatedAt:auditAt,retentionDays:31,rows:[{unrelated:'never retained'}],publicReferenceDecisions:fixtures.map(f=>f.record),publicReferenceEvidence:fixtures.map(f=>f.entry)});
const contextFor=(text,name=String(count++))=>{const base=path.join(dir,name);fs.mkdirSync(base);const bytes=typeof text==='string'?text:JSON.stringify(text);fs.writeFileSync(path.join(base,'prediction-snapshots.json'),bytes);return{generationDir:base,manifest:{files:[{path:'prediction-snapshots.json',bytes:Buffer.byteLength(bytes),sha256:sha(bytes)}]}};};
after(()=>{trust.cleanup();assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));assert.ok(path.basename(dir).startsWith('football-pg-reference-'));fs.rmSync(dir,{recursive:true,force:true});});
test('complete arrays retain order, metadata and exact archive/index hashes including odd leaf proofs',()=>{
 const cases=[[],[fixture({id:'88601'})],[fixture({id:'88602'}),fixture({id:'88603'}),fixture({id:'88604'})]];
 for(const fixtures of cases){const p=payload(fixtures);if(fixtures.length){p.publicReferenceEvidence.push(structuredClone(fixtures[0].entry));p.publicReferenceEvidence.push({referenceHash:'f'.repeat(64),evidence:{orphan:true}});}const actual=read(contextFor(p));assert.deepEqual(actual,{updatedAt:p.updatedAt,retentionDays:p.retentionDays,publicReferenceDecisions:p.publicReferenceDecisions,publicReferenceEvidence:p.publicReferenceEvidence});const expectedArchive=buildPublicReferenceArchive(p),archive=buildPublicReferenceArchive(actual);assert.deepEqual(archive,expectedArchive);assert.deepEqual(buildPublicReferenceIndex(archive),buildPublicReferenceIndex(expectedArchive));}
});
test('manifest admission rejects missing membership, wrong size/hash and malformed skipped candidates',()=>{
 assert.throws(()=>read({}),{code:'INVALID_CONTEXT'});const c=contextFor(payload([]));assert.throws(()=>read({...c,manifest:{files:[]}}),{code:'FILE_NOT_IN_MANIFEST'});
 const wrongHash=structuredClone(c);wrongHash.manifest.files[0].sha256='0'.repeat(64);assert.throws(()=>read(wrongHash),{code:'FILE_HASH_MISMATCH'});
 const wrongSize=structuredClone(c);wrongSize.manifest.files[0].bytes++;assert.throws(()=>read(wrongSize),{code:'FILE_SIZE_MISMATCH'});
 assert.throws(()=>read(contextFor('{"publicReferenceDecisions":[],"publicReferenceEvidence":[],"rows":[1,]}')),{code:'FILE_JSON_INVALID'});
 assert.throws(()=>read(contextFor('{"publicReferenceEvidence":[],"publicReferenceEvidence":null}')),{code:'FILE_JSON_INVALID'});
});
test('explicit aggregate/item bounds fail instead of returning partial or silently empty arrays',()=>{
 const p=payload([fixture()]),c=contextFor(p);assert.throws(()=>read(c,{maxRetainedChars:10}),{code:'POSTGRES_REFERENCE_ADMISSION_LIMIT'});assert.throws(()=>read(c,{maxItems:1}),{code:'POSTGRES_REFERENCE_ADMISSION_LIMIT'});assert.throws(()=>read(c,{maxRetainedChars:321*1024*1024}),/invalid native reference admission bound/);assert.equal(read(c).publicReferenceEvidence.length,1);
});
test('unrelated corrupt evidence cannot produce a partial valid projected archive',()=>{
 const fixtures=[fixture({id:'88605'}),fixture({id:'88606'})],p=payload(fixtures);p.publicReferenceEvidence[1].evidence.probabilityModel.version='corrupt';assert.throws(()=>buildPublicReferenceArchive(read(contextFor(p))),/PUBLIC_REFERENCE_EVIDENCE_BINDING_INVALID/);
});
test('actual native source iterator emits exactly the original row bytes and preserves unmanaged inventory',async()=>{
 const base=path.join(dir,'native');fs.mkdirSync(base);const publicDataDir=path.join(base,'public');fs.mkdirSync(publicDataDir);const storeDir=path.join(base,'store'),p=payload([fixture({id:'88607'}),fixture({id:'88608'})]);
 const meta={sourceCycleId:'qa-pg-reference',updatedAt:auditAt,source:'sporttery'},external={updatedAt:auditAt,source:'external',matches:{}};
 const files={'matches-current.json':[],'matches-history.json':[],'sync-meta.json':meta,'external-signals.json':external,'odds-history.json':{rows:[]},'prediction-snapshots.json':p,'model-calibration.json':{version:'qa',generatedAt:auditAt}};
 for(const [name,value]of Object.entries(files))fs.writeFileSync(path.join(publicDataDir,name),JSON.stringify(value));commitCurrentDataGeneration({storeDir,publicDataDir,sourceCycleId:meta.sourceCycleId,committedAt:auditAt});
 const source=createPostgresGenerationSource({storeDir,publicDataDir});
 try{await source.prepare({query:async sql=>({rows:sql.includes('SELECT id FROM football.source_snapshots')?[{id:'independent:keep'},{id:INDEX_PREFIX+'stale'}]:[]})},{mode:'backfill'});
  const actual = [];
  for await (const row of source.tableRows('source_snapshots')) {
    if (row.id === 'external-signals:current') {
      const {fileJsonPayloadChunks} = require('../scripts/postgresFileJsonPayload.cjs');
      let payload = '';
      for await (const chunk of fileJsonPayloadChunks(row.payload)) payload += chunk;
      actual.push({...row, payload});
    } else {
      actual.push(row);
    }
  }
  const archive=buildPublicReferenceArchive(p),index=buildPublicReferenceIndex(archive),expected=[{id:'sync-meta:current',source:'sporttery',captured_at:auditAt,payload:JSON.stringify(meta)},{id:'external-signals:current',source:'external',captured_at:auditAt,payload:JSON.stringify(external)},{id:SOURCE_ID,source:archive.source,captured_at:archive.lastRecordedAt,payload:JSON.stringify(archive)},...([{id:INDEX_ID,payload:index.manifest},...index.shards].map(row=>({id:row.id,source:'sporttery:public-reference-index',captured_at:archive.lastRecordedAt,payload:JSON.stringify(row.payload)})))].sort((a,b)=>Buffer.compare(Buffer.from(a.id),Buffer.from(b.id)));
  assert.deepEqual(actual,expected);assert.deepEqual(new Set(source.activeIds('source_snapshots')),new Set(['independent:keep',...expected.map(row=>row.id)]));source.beforeCommit();
 }finally{source.close();}
});
test('spooled native state iterators preserve canonical merge bytes, timestamp order and complete lazy archive inputs',async()=>{
 const {canonicalPredictionState,canonicalOddsState,mergeCanonicalPredictionStates,mergeCanonicalOddsStates}=require('../scripts/sqliteWarehouse.cjs');
 const {rowFromState}=require('../scripts/postgresGenerationSource.cjs');
 const {attachArchivedPreMatchPredictions}=require('../scripts/syncData.cjs');
 const base=path.join(dir,'states');fs.mkdirSync(base);const publicDataDir=path.join(base,'public');fs.mkdirSync(publicDataDir);const storeDir=path.join(base,'store');
 const at='2026-09-09T00:01:00.000Z',later='2026-09-09T01:01:00.000Z';
 const prediction={matchId:'sporttery_qa-state',sourceMatchId:'qa-state',phase:'pre-match',signature:'original-draw',capturedAt:at,tipCode:'X',note:'原始预测'};
 const odds={matchId:prediction.matchId,sourceMatchId:prediction.sourceMatchId,poolCode:'HAD',capturedAt:at,odds1:2,oddsX:3.6,odds2:3.1};
 const predictions=[prediction,{...prediction,lastSeenAt:later,seenCount:2},{...prediction,signature:'other-state',capturedAt:later}],prices=[odds,{...odds,lastSeenAt:later,seenCount:2},{...odds,odds1:2.1,capturedAt:later}];
 const matches=[{id:prediction.matchId,sourceMatchId:prediction.sourceMatchId,status:'FINISHED',kickoffTime:'2026-09-10T10:00:00.000Z',eventVersion:'2026-09-10T10:00:00.000Z',scoreHome:1,scoreAway:1}];
 const files={'matches-current.json':[],'matches-history.json':matches,'sync-meta.json':{sourceCycleId:'qa-state-spool',updatedAt:at},'external-signals.json':{updatedAt:at,matches:{}},'odds-history.json':{rows:prices},'prediction-snapshots.json':{rows:predictions},'model-calibration.json':{version:'qa',generatedAt:at}};
 for(const[name,value]of Object.entries(files))fs.writeFileSync(path.join(publicDataDir,name),JSON.stringify(value));commitCurrentDataGeneration({storeDir,publicDataDir,sourceCycleId:'qa-state-spool',committedAt:at});
 const source=createPostgresGenerationSource({storeDir,publicDataDir,referenceTempDir:base});
 try{await source.prepare({query:async()=>({rows:[]})},{mode:'backfill'});
  for(const[kind,input,canonical,merge]of [['prediction',predictions,canonicalPredictionState,mergeCanonicalPredictionStates],['odds',prices,canonicalOddsState,mergeCanonicalOddsStates]]){
   const expected=new Map();for(const row of input){const value=canonical(row);expected.set(value.id,merge(expected.get(value.id),value));}
   const actual=[];for await(const row of source.tableRows(kind==='prediction'?'prediction_snapshots':'odds_snapshots'))actual.push(row);
   assert.deepEqual(actual,[...expected.values()].map(value=>rowFromState(value,kind)).sort((a,b)=>Buffer.compare(Buffer.from(a.id),Buffer.from(b.id))));
  }
  const actual=[];for await(const row of source.tableRows('match_snapshots'))actual.push(row);
  const expected=attachArchivedPreMatchPredictions(matches,{rows:predictions},null,new Date().toISOString());
  assert.deepEqual(actual.map(row=>JSON.parse(row.payload)),expected);
 }finally{source.close();}
 assert.equal(fs.readdirSync(base).some(name=>name.startsWith('football-pg-')),false);
});
test('unique bound evidence over 256 MiB materializes and validates with bounded 1536 MiB heap',()=>{
 const base=path.join(dir,'large');fs.mkdirSync(base);const filePath=path.join(base,'prediction-snapshots.json'),records=[],evidenceHash=crypto.createHash('sha256'),fd=fs.openSync(filePath,'w');evidenceHash.update('[');
 try{fs.writeSync(fd,'{"updatedAt":'+JSON.stringify(auditAt)+',"retentionDays":31,"publicReferenceEvidence":[');for(let i=0;i<130;i++){const f=fixture({id:String(885000+i),mutateSource:source=>{source.probabilityModel.padding='x'.repeat(2*1024*1024);}}),entry=JSON.stringify(f.entry);records.push(f.record);fs.writeSync(fd,(i?',':'')+entry);evidenceHash.update((i?',':'')+entry);}evidenceHash.update(']');fs.writeSync(fd,'],"publicReferenceDecisions":'+JSON.stringify(records)+',"rows":[]}');}finally{fs.closeSync(fd);}
 const bytes=fs.statSync(filePath).size,fileHash=crypto.createHash('sha256'),buffer=Buffer.alloc(1024*1024),hashFd=fs.openSync(filePath,'r');try{let n;while((n=fs.readSync(hashFd,buffer,0,buffer.length,null)))fileHash.update(buffer.subarray(0,n));}finally{fs.closeSync(hashFd);}
 const c={generationDir:base,manifest:{files:[{path:'prediction-snapshots.json',bytes,sha256:fileHash.digest('hex')}]}},contextPath=path.join(base,'context.json');fs.writeFileSync(contextPath,JSON.stringify(c));assert.ok(bytes>256*1024*1024&&bytes<320*1024*1024);assert.throws(()=>readGenerationSelectedObject(c,'prediction-snapshots.json',{keys:['publicReferenceDecisions','publicReferenceEvidence']}),{code:'SELECTED_JSON_VALUE_LIMIT'});
 const program=`const fs=require('node:fs');const {readPostgresReferenceSnapshot:read}=require(${JSON.stringify(require.resolve('../scripts/postgresGenerationSource.cjs'))});const {buildPublicReferenceArchive:archive,buildPublicReferenceIndex:index}=require(${JSON.stringify(require.resolve('../server/publicReferenceArchive.cjs'))});const value=read(JSON.parse(fs.readFileSync(process.argv[1],'utf8'))),a=archive(value),i=index(a);process.stdout.write(JSON.stringify({records:value.publicReferenceDecisions.length,evidence:value.publicReferenceEvidence.length,archiveHash:a.contentHash,evidenceHash:a.evidenceContentHash,indexRows:i.manifest.rowCount,archiveVersion:i.manifest.archiveContentHash,evidenceVersion:i.manifest.evidenceContentHash}));`;
 const child=spawnSync(process.execPath,['--max-old-space-size=1536','-e',program,contextPath],{encoding:'utf8',timeout:180000,windowsHide:true,maxBuffer:1024*1024});assert.equal(child.status,0,child.stderr);const expectedHash=sha(JSON.stringify(records)),expectedEvidence=evidenceHash.digest('hex');assert.deepEqual(JSON.parse(child.stdout),{records:130,evidence:130,archiveHash:expectedHash,evidenceHash:expectedEvidence,indexRows:130,archiveVersion:expectedHash,evidenceVersion:expectedEvidence});
});

// Feed the actual immutable reader, including the spool, with a deterministic
// snapshot client. PostgreSQL integration also exercises the SQL itself.
async function projectStatePage(kind, records, previous, change, options = {}) {
  const base = fs.mkdtempSync(path.join(dir, 'state-page-'));
  const publicDataDir = path.join(base, 'public'), storeDir = path.join(base, 'store');
  fs.mkdirSync(publicDataDir);
  const files = {
    'matches-current.json': [], 'matches-history.json': [],
    'sync-meta.json': { sourceCycleId: 'state-page', updatedAt: auditAt },
    'external-signals.json': { updatedAt: auditAt, matches: {} },
    'odds-history.json': { rows: kind === 'odds' ? records : [] },
    'prediction-snapshots.json': { rows: kind === 'prediction' ? records : [] },
    'model-calibration.json': { version: 'qa', generatedAt: auditAt },
  };
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(publicDataDir, name), JSON.stringify(data));
  const publish = sourceCycleId => {
    if (sourceCycleId === 'replacement') fs.writeFileSync(path.join(publicDataDir, 'odds-history.json'), JSON.stringify({ rows: [fixturePrice(9999)] }));
    fs.writeFileSync(path.join(publicDataDir, 'sync-meta.json'), JSON.stringify({ sourceCycleId, updatedAt: auditAt }));
    return commitCurrentDataGeneration({ publicDataDir, storeDir, sourceCycleId, committedAt: auditAt });
  };
  publish('state-page');
  const source = createPostgresGenerationSource({ publicDataDir, storeDir, referenceTempDir: base, ...options });
  const table = kind + '_snapshots', pages = [], actual = [];
  const inventory = new Map(previous.map(row => [row.id, { ...row, row_version: '100' }]));
  const client = { async query(sql, args) {
    if (!sql.includes('FROM football.' + table)) return { rows: [] };
    assert.match(sql, /xmin::text AS row_version/);
    if (!args) return { rows: [...inventory.values()].map(({ payload, ...row }) => row) };
    assert.match(sql, /WHERE id = ANY\(\$1::text\[\]\)/);
    assert.match(sql, /CASE WHEN octet_length\(payload::text\) <= \$2::integer THEN payload::text END/);
    const [ids, max] = args;
    assert(ids.length <= 128 && ids.length > 0);
    assert(ids.length === 1 ? max === 128 * 1024 * 1024 : max * ids.length <= 4 * 1024 * 1024);
    pages.push(ids);
    const rows = ids.map(id => {
      const row = inventory.get(id);
      return { ...row, payload: Buffer.byteLength(row.payload) > max ? null : row.payload };
    }).reverse();
    if (change) change(rows, pages.length, publish);
    return { rows };
  } };
  try {
    await source.prepare(client, { mode: 'incremental' });
    for await (const row of source.tableRows(table)) actual.push(row);
    return { actual, pages, activeIds: source.activeIds(table) };
  } finally {
    source.close();
    assert.equal(fs.readdirSync(base).some(name => name.startsWith('football-pg-')), false);
  }
}
const warehouse = require('../scripts/sqliteWarehouse.cjs');
const asRow = require('../scripts/postgresGenerationSource.cjs').rowFromState;
const fixturePrice = id => ({
  sourceMatchId: String(id), matchId: 'sporttery_' + id, capturedAt: '2026-09-09T01:00:00.000Z',
  poolCode: 'HAD', odds1: 2, oddsX: 3.6, odds2: 3.1,
});
const byId = (a, b) => Buffer.compare(Buffer.from(a.id), Buffer.from(b.id));

test('native odds batch reads preserve serial merge, retention and byte order across mixed pages', async () => {
  const { canonicalOddsState: canonical, mergeCanonicalOddsStates: merge } = warehouse;
  const records = Array.from({ length: 1020 }, (_, i) => fixturePrice(i + 101));
  const previous = records.slice(0, 1011).map(row => asRow(canonical({
    ...row, capturedAt: '2026-09-09T00:00:00.000Z', seenCount: 2, note: '旧记录',
  }), 'odds'));
  const prior = new Map(previous.map(row => [row.id, row]));
  const { actual, pages, activeIds } = await projectStatePage('odds', records, previous, null,
    { oddsLimit: 1100, oddsStateLimit: 1000 });
  const expected = records.map(record => {
    const state = canonical(record);
    return asRow(merge(canonical(prior.get(state.id)), state), 'odds');
  }).sort(byId).slice(-1000);
  assert.deepEqual(actual, expected);
  assert.deepEqual(activeIds, expected.map(row => row.id).reverse());
  assert.equal(pages.length, 8);
  assert.deepEqual(pages.flat(), expected.filter(row => prior.has(row.id)).map(row => row.id));
});

test('native prediction pages skip unchanged metadata and isolate large UTF-8 payloads', async () => {
  const { canonicalPredictionState: canonical, mergeCanonicalPredictionStates: merge } = warehouse;
  const records = Array.from({ length: 96 }, (_, i) => ({
    matchId: 'sporttery_' + i, sourceMatchId: String(i), phase: 'pre-match', signature: 'original',
    capturedAt: '2026-09-09T01:00:00.000Z', tipCode: 'X',
  }));
  const previous = records.map((row, i) => asRow(canonical({
    ...row, note: i === 1 ? '原始记录'.repeat(20000) : '原始记录',
    capturedAt: i ? '2026-09-09T00:00:00.000Z' : row.capturedAt,
  }), 'prediction'));
  const { actual, pages } = await projectStatePage('prediction', records, previous);
  assert.deepEqual(actual, records.slice(1).map((row, i) =>
    asRow(merge(canonical(previous[i + 1]), canonical(row)), 'prediction')).sort(byId));
  assert.equal(pages.length, 2);
  assert(!pages.flat().includes(previous[0].id));
  assert.deepEqual(pages[1], [previous[1].id]);
});

test('native pages fail closed on missing, duplicate, unexpected or changed state and pointer changes', async () => {
  const records = [fixturePrice(990), fixturePrice(991)];
  const previous = records.map(row => asRow(warehouse.canonicalOddsState(row), 'odds'));
  for (const change of [
    rows => rows.pop(),
    rows => { rows[1] = rows[0]; },
    rows => { rows[0].id = 'unrequested'; },
    rows => { rows[0].state_key += '-different'; },
    rows => { rows[0].row_version = '101'; },
  ]) await assert.rejects(projectStatePage('odds', records, previous, change), /inventory changed/);
  await assert.rejects(projectStatePage('odds', records, previous, rows => { rows[0].payload = null; }), /single-row byte limit/);
  await assert.rejects(projectStatePage('odds', records, previous, (rows, n, publish) => publish('replacement')),
    { code: 'DATA_GENERATION_POINTER_CHANGED' });
});
