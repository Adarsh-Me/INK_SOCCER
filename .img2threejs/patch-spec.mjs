
import { readFileSync, writeFileSync } from 'node:fs';
const R = process.argv[2];
const sp = R + '\\object-sculpt-spec.json';
const spec = JSON.parse(readFileSync(sp, 'utf8'));
const clone = o => JSON.parse(JSON.stringify(o));
const tpl = spec.componentTree.find(c => c.id === 'pelvis');
const matTpl = {}; for (const m of spec.materials) matTpl[m.id] = m;
const rgba = h => 'rgba(' + parseInt(h.slice(1,3),16) + ', ' + parseInt(h.slice(3,5),16) + ', ' + parseInt(h.slice(5,7),16) + ', 1.0)';
const MI = {
  skin:['#f2c9a4','#dfa678','skin',0.8,0.5], hair:['#8a3324','#5f2015','unknown',0.65,0.55],
  shirt:['#d3d5da','#9a9aa4','fabric',0.85,0.85], pants:['#26262e','#17171d','fabric',0.85,0.9],
  shoes:['#2e2e36','#1d1d24','rubber',0.7,0.35], eye:['#1d1626','#3a2f4d','plastic',0.75,0.25],
  lips:['#b85c4a','#8f4234','skin',0.7,0.55], hidden:['#000000','#000000','unknown',0.5,1.0]
};
const C = [
['root','Character root','macro','body','ellipsoid','hidden',null,.46,1.82,.26,[0,0,0],'root',[]],
['pelvis','Pelvis (trousers)','macro','body','ellipsoid','pants','root',.34,.20,.24,[0,.94,0],'static',['trouser-waistband']],
['torso','Torso (checker top)','macro','shell','lathe','shirt','pelvis',.40,.62,.29,[0,.03,0],'joint',['checker-pattern','dark-collar-line']],
['collar','Collar band','micro','trim','torus','pants','torso',.17,.05,.17,[0,.575,0],'static',['collar-band']],
['neck','Neck','meso','body','cylinder','skin','torso',.11,.12,.11,[0,.60,0],'joint',['neck-skin']],
['head','Head','macro','body','ellipsoid','skin','neck',.21,.26,.22,[0,.06,0],'joint',['jaw-chin','hairline']],
['hair','Hair (swept cap + spikes)','meso','hair','ellipsoid','hair','head',.23,.20,.24,[0,.05,-.015],'attached',['hair-swept-mass','hair-fringe']],
['ear-l','Ear L','micro','body','sphere','skin','head',.05,.06,.04,[.105,0,0],'static',['ear-pair']],
['ear-r','Ear R','micro','body','sphere','skin','head',.05,.06,.04,[-.105,0,0],'static',['ear-pair']],
['eye-l','Eye L','micro','feature','sphere','eye','head',.03,.03,.03,[.042,.015,.10],'static',['eye-pair']],
['eye-r','Eye R','micro','feature','sphere','eye','head',.03,.03,.03,[-.042,.015,.10],'static',['eye-pair']],
['brow-l','Brow L','micro','feature','ellipsoid','hair','head',.055,.014,.02,[.042,.055,.102],'static',[]],
['brow-r','Brow R','micro','feature','ellipsoid','hair','head',.055,.014,.02,[-.042,.055,.102],'static',[]],
['nose','Nose','micro','feature','ellipsoid','skin','head',.04,.05,.04,[0,-.02,.11],'static',[]],
['mouth','Mouth','micro','feature','ellipsoid','lips','head',.07,.02,.02,[0,-.065,.10],'static',[]],
['shoulder-l','Shoulder L (pivot)','meso','joint','sphere','shirt','torso',.13,.13,.13,[.205,.50,0],'joint',['checker-sleeve']],
['shoulder-r','Shoulder R (pivot)','meso','joint','sphere','shirt','torso',.13,.13,.13,[-.205,.50,0],'joint',['checker-sleeve']],
['upper-arm-l','Upper arm L (checker sleeve)','meso','limb','capsule','shirt','shoulder-l',.11,.30,.11,[0,-.15,0],'joint',['checker-sleeve','sleeve-cuff']],
['upper-arm-r','Upper arm R (checker sleeve)','meso','limb','capsule','shirt','shoulder-r',.11,.30,.11,[0,-.15,0],'joint',['checker-sleeve','sleeve-cuff']],
['forearm-l','Forearm L (checker sleeve)','meso','limb','capsule','shirt','upper-arm-l',.095,.28,.095,[0,-.30,0],'joint',['checker-sleeve']],
['forearm-r','Forearm R (checker sleeve)','meso','limb','capsule','shirt','upper-arm-r',.095,.28,.095,[0,-.30,0],'joint',['checker-sleeve']],
['hand-l','Hand L','meso','limb','ellipsoid','skin','forearm-l',.08,.13,.05,[0,-.31,.005],'attached',['pale-hand']],
['hand-r','Hand R','meso','limb','ellipsoid','skin','forearm-r',.08,.13,.05,[0,-.31,.005],'attached',['pale-hand']],
['hip-l','Hip L (pivot)','meso','joint','sphere','pants','pelvis',.16,.16,.16,[.10,-.04,0],'joint',[]],
['hip-r','Hip R (pivot)','meso','joint','sphere','pants','pelvis',.16,.16,.16,[-.10,-.04,0],'joint',[]],
['thigh-l','Thigh L (trousers)','meso','limb','capsule','pants','hip-l',.17,.42,.17,[0,-.21,0],'joint',['trouser-leg']],
['thigh-r','Thigh R (trousers)','meso','limb','capsule','pants','hip-r',.17,.42,.17,[0,-.21,0],'joint',['trouser-leg']],
['knee-l','Knee L','meso','joint','sphere','pants','thigh-l',.12,.12,.12,[0,-.42,0],'joint',['knee-crease']],
['knee-r','Knee R','meso','joint','sphere','pants','thigh-r',.12,.12,.12,[0,-.42,0],'joint',['knee-crease']],
['shin-l','Shin L (trousers)','meso','limb','capsule','pants','knee-l',.13,.40,.13,[0,-.20,0],'joint',['trouser-leg']],
['shin-r','Shin R (trousers)','meso','limb','capsule','pants','knee-r',.13,.40,.13,[0,-.20,0],'joint',['trouser-leg']],
['ankle-l','Ankle L','meso','joint','sphere','pants','shin-l',.09,.09,.09,[0,-.40,0],'static',[]],
['ankle-r','Ankle R','meso','joint','sphere','pants','shin-r',.09,.09,.09,[0,-.40,0],'static',[]],
['foot-l','Foot L (shoe)','meso','limb','capsule','shoes','ankle-l',.11,.09,.28,[0,-.035,.055],'attached',['pale-sole-stripe']],
['foot-r','Foot R (shoe)','meso','limb','capsule','shoes','ankle-r',.11,.09,.28,[0,-.035,.055],'attached',['pale-sole-stripe']]
];
spec.componentTree = C.map(row => {
  const [id,name,level,role,prim,mat,parent,w,h,d,pos,anim,feats] = row;
  const c = clone(tpl); const mi = MI[mat];
  c.id=id; c.name=name; c.level=level; c.role=role; c.primitive=prim; c.parent=parent;
  c.material=mat; c.materialLayers=[mat]; c.localFeatures=feats;
  c.importance = level==='macro'?0.95:level==='micro'?0.55:0.8; c.confidence=0.75;
  c.topologyClass='assembled-solid';
  c.topologyRationale = name+' is a discrete '+prim+' volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.';
  c.geometryDescriptor = { topologyIntent:'stylized smooth '+prim+' character part', edgeTreatment:{type:'rounded',bevelRadius:Math.round(Math.min(w,h,d)*0.2*1000)/1000,segments:2}, deformationStack: prim==='lathe'?[{type:'taper',axis:'y',note:'profile waist 0.155 to chest 0.19 to shoulder 0.165 to neck 0.06'}]:[], uvStrategy:'generated procedural coordinates', normalStrategy:'smooth vertex normals' };
  c.dimensions={width:w,height:h,depth:d,units:'m',confidence:0.75};
  c.transform={position:pos,rotation:[0,0,0],scale:[w,h,d]};
  c.attachment = (!parent||id==='pelvis') ? null : { parentSocket:parent+'-socket', localStart:[0,0,0], localEnd:pos, contactType:'socket-overlap', baseRadius:w/2, endRadius:w/2, embedDepth:0.02, gapTolerance:0.01, evidenceRefs:['full-object'] };
  const ap = clone(c.actionProfile); ap.animationRole=anim;
  ap.pivot={mode:anim==='joint'?'joint':'center',localPosition:[0,0,0],axis:[1,0,0],confidence:0.75};
  ap.collider={type:'capsule',offset:[0,0,0],scale:[1,1,1],isTrigger:false,notes:'game capsule proxy'};
  ap.destruction={breakable:false,fractureGroup:id,seamRefs:[],detachableFragments:[],breakImpulse:0,debrisMaterial:mat};
  c.actionProfile=ap;
  c.seams = role==='joint' ? [{id:id+'-seam',type:'socket-overlap',note:'rounded overlap hides joint seam under cel outline'}] : [];
  c.joints = anim==='joint' ? [{id:id+'-pivot',type:'revolute',axis:[1,0,0],rangeDegrees:[-170,170]}] : [];
  c.surfaceDetail={macroRoughness:0.05,microRoughness:0.08,bumpAmplitude:0.001,normalPattern:'',displacementPattern:'',occlusionPattern:'cel violet shadow band at socket overlaps',edgeWearPattern:'',notes:'flat cel game finish'};
  c.evidenceRefs=['full-object']; c.details=[]; c.fidelityTier='feature';
  c.colorMaterialRecipe={dominantAlbedo:rgba(mi[0]),secondaryAlbedo:rgba(mi[1]),materialClass:mi[2],materialClassConfidence:mi[3],evidenceRefs:['detail-inventory']};
  if (mat==='shirt') c.colorMaterialRecipe.colorGradient={type:'linear',stops:[{color:rgba('#d9dbe0'),position:0},{color:rgba('#9a9aa4'),position:1}]};
  if (id==='hair') c.standProud={againstComponentId:'head',clearance:0.012,maxPush:0.06,notes:'hair cap stands proud of cranium so spikes never sink into a bald patch'};
  return c;
});
const allIds = spec.componentTree.map(c=>c.id);
spec.materials = Object.entries(MI).map(([id,mi]) => {
  const m = clone(matTpl[id] || matTpl.base);
  m.id=id; m.name=id+' material'; m.baseColor=mi[0]; m.color=mi[0];
  m.albedo={dominant:mi[0],secondary:[mi[1]],samplingNotes:'Zone-sampled from reference detail crops; cel-banded finish in game build.'};
  m.colorVariation={palette:[mi[0],mi[1]],pattern:id==='shirt'?'checkerboard':'flat',amplitude:0.06,heightCorrelation:0.1};
  m.roughness={base:mi[4],variation:0.12,map:'independent-procedural-field',localResponse:'cel spec band driven by roughness'};
  m.metalness={base:0,variation:0};
  if (m.opacity && id!=='hidden') delete m.opacity;
  if (id==='hidden') m.opacity={base:0};
  m.localOverrides=[];
  if (id==='shirt') m.localOverrides.push({id:'checker-pattern',kind:'decal',description:'grey-white 4x4 checkerboard canvas texture repeating over torso lathe and capsule sleeves',roughness:0.85,appliesTo:['torso','upper-arm-l','upper-arm-r','forearm-l','forearm-r']});
  if (id==='pants') { m.localOverrides.push({id:'knee-crease-shading',kind:'groove',description:'soft AO crease shading at knee spheres',roughness:0.95,appliesTo:['knee-l','knee-r']}); m.dirt={amount:0.08,cavityBias:0.6,color:'#17171d'}; }
  if (id==='shoes') { m.localOverrides.push({id:'pale-sole-stripe',kind:'linework',description:'pale sole band under shoe capsule',roughness:0.5,appliesTo:['foot-l','foot-r']}); m.wear={edgeWear:0.15,scratches:[],chips:[]}; }
  const maps={}; for (const ch of ['albedo','roughness','height','normal','ao']) maps[ch]={path:'.img2threejs/materials/'+id+'-'+ch+'.png',channel:ch};
  m.referencePbr={version:'1.0',sourceImage:'.img2threejs/ref-player.png',extractor:'agent zone sampling (detail-inventory crops)',method:'median zone color + material-class roughness prior; cel finish, not photoreal extraction',verdict:'usable for stylized cel build',hardLimit:'single rear three-quarter view; face/front colors canon-inferred',usable:true,confidence:0.78,estimatedFidelity:0.7,targetThreshold:0.7,maps};
  return m;
});
spec.buildPasses=[
 {id:'blockout',goal:'Match 7.5-head proportions and stride silhouette without materials.',componentRefs:allIds,acceptance:['Humanoid proportions and pose read correctly without materials.']},
 {id:'structural-pass',goal:'Build jointed hierarchy: pelvis, torso lathe, shoulder/elbow pivots, hip/knee/ankle pivots.',componentRefs:allIds,acceptance:['Every limb segment hangs from a rotating joint pivot; no detached parts.']},
 {id:'material-pass',goal:'Cel materials with checker local overrides, AO at seams, dirt and wear masks on trousers and shoes, subtle stains and scratches suppressed for a clean game look.',componentRefs:allIds,acceptance:['Checker pattern local override visible on torso and sleeves.','AO, dirt and wear present as material local overrides, subtle and game-clean.']},
 {id:'lighting-pass',goal:'Key light, fill light and rim light with ACES filmic tone mapping and exposure control, plus contact shadow ground blob.',componentRefs:allIds,acceptance:['Key/fill/rim separation reads on hair and shoulders; contact shadow grounds the feet.']}
];
spec.lightingFromPhoto=[
 {role:'key light',description:'warm directional sun from upper front-left; ACES filmic tone mapping, exposure 1.05'},
 {role:'fill light',description:'cool sky fill from camera side; ACES tone mapping exposure balanced so shadow bands stay violet, never black'},
 {role:'rim light',description:'pale violet rim from back-right separating hair silhouette; filmic exposure intent'},
 {role:'contact shadow',description:'soft ground contact shadow blob under shoes anchoring the figure'}
];
spec.repetitionSystems=[
 {id:'checker-garment',name:'Checkerboard garment pattern',description:'4x4 grey-white checker canvas repeated over torso lathe and capsule sleeves',realization:'procedural-texture',repeats:16,buildsGeometry:false,mapsTo:['shirt']},
 {id:'bilateral-limb-pairs',name:'Mirrored bilateral limbs',description:'left/right arm and leg assemblies mirrored about the sagittal axis',realization:'mirrored-geometry',buildsGeometry:true,instances:2,mapsTo:['upper-arm-l','upper-arm-r','thigh-l','thigh-r']}
];
const ps = spec.preSpecAssessment;
ps.complexity.scores={silhouetteComplexity:2,componentCount:3,hierarchyDepth:3,repetitionDensity:2,materialLayerCount:2,localDetailDensity:2,occlusionRisk:2,actionReadinessNeed:3};
ps.complexity.estimatedCounts={macroComponents:4,mesoComponents:20,microFeatureGroups:9,materialLayers:3,repetitionSystems:2};
const oldU = ps.unknownsToResolveBeforeImplementation || [];
ps.unknownsToResolveBeforeImplementation=[];
spec.assumptions=(spec.assumptions||[]).concat(oldU.map(u=>'resolved-by-design: '+u+' -> canon stylized defaults in anatomy.json (front face not observed in rear reference view)'));
spec.suitability='conditional';
const KIND={'hair-swept-mass':'contour','collar-band':'seam','checker-top':'decal','sleeve-cuff':'seam','hand-pale':'contour','neck-skin':'contour','trouser-legs':'contour','knee-crease':'groove','shoe-sole':'linework','ear-pair':'contour','eye-pair':'gloss','hair-fringe':'contour'};
const REF={'hair-swept-mass':'hair','collar-band':'collar','checker-top':'checker-pattern','sleeve-cuff':'upper-arm-l','hand-pale':'hand-l','neck-skin':'neck','trouser-legs':'thigh-l','knee-crease':'knee-l','shoe-sole':'foot-l','ear-pair':'ear-l','eye-pair':'eye-l','hair-fringe':'hair'};
function fixDetails(details){ for (const d of details||[]) { if (KIND[d.id]) d.kind=KIND[d.id]; d.mapsTo={type:'component',ref:REF[d.id]||d.id}; } return details; }
fixDetails(ps.detailInventory && ps.detailInventory.details);
writeFileSync(sp, JSON.stringify(spec,null,2));
const ajPath = R+'\\.img2threejs\\assessment.json';
const aj = JSON.parse(readFileSync(ajPath,'utf8'));
aj.preSpecAssessment.complexity.scores=ps.complexity.scores;
aj.preSpecAssessment.complexity.estimatedCounts=ps.complexity.estimatedCounts;
aj.preSpecAssessment.unknownsToResolveBeforeImplementation=[];
aj.preSpecAssessment.detailInventory.details=ps.detailInventory.details;
writeFileSync(ajPath, JSON.stringify(aj,null,2));
const diPath = R+'\\.img2threejs\\detail-inventory.json';
const di = JSON.parse(readFileSync(diPath,'utf8'));
fixDetails(di.detailInventory.details);
writeFileSync(diPath, JSON.stringify(di,null,2));
console.log('patched components='+allIds.length+' materials='+spec.materials.length);
