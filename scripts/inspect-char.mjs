import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read('public/assets/models/character.glb');
for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
  const pos = prim.getAttribute('POSITION'); const min=[1e9,1e9,1e9], max=[-1e9,-1e9,-1e9];
  for (let i=0;i<pos.getCount();i++){const v=pos.getElement(i,[]); for(let k=0;k<3;k++){min[k]=Math.min(min[k],v[k]);max[k]=Math.max(max[k],v[k]);}}
  console.log(mesh.getName(), pos.getCount(), min, max);
}
for (const n of doc.getRoot().listNodes()) if (n.getMesh() || /armature|root|hips/i.test(n.getName())) console.log('node', n.getName(), n.getTranslation(), n.getScale());
