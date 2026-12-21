import {readFile,writeFile} from 'node:fs/promises';
import {loadCharacter,bakeCharacter} from '../src/retarget.js';
import {autoMap} from '../src/automap.js';
import {link,fromSuggestions,optionsFor,sources,validateProfile} from '../src/profiles.js';
import {probeMotion} from '../src/probe.js';

for(const name of ['Ghost','FourArms']) {
  const actor=await loadCharacter(new Blob([await readFile('dist/'+name+'.glb')]));
  const profile=fromSuggestions(actor,autoMap(actor));
  if(name==='Ghost') {
    // Divert the left knee bend to the tail and retain some of the Hover clip.
    profile.links.push({...link('LeftLeg','Tail1'),mode:'chain',end:'Tail3',
      weight:.65,delay:125,offset:[-20,0,0],lift:12});
  } else {
    for(const side of ['Left','Right']) for(const part of ['Arm','ForeArm','Hand']) {
      const source=side+part;
      profile.links.push({...link(source,'Extra'+source),delay:150,weight:.7});
    }
  }
  profile.ignored=sources.filter(s=>!profile.links.some(l=>l.source===s));
  const checked=validateProfile(actor,profile);
  const clip=bakeCharacter(actor,probeMotion(),{...optionsFor(checked),baseIndex:0});
  if(clip.tracks.some(t=>!t.values.every(Number.isFinite))) throw new Error('Invalid pose '+name);
  await writeFile('dist/'+name+'.rig.json',JSON.stringify(checked,null,2));
  console.log(name,checked.links.length,'links');
}
