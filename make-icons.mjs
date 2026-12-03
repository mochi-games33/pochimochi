import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const dir=new URL('../icons/',import.meta.url);
mkdirSync(dir,{recursive:true});
const palette={
  '.':[245,155,176], '#':[74,47,54], 'w':[255,253,248], 'p':[247,168,186]
};
const face=[
  '...##.......##...',
  '..#ww#.....#ww#..',
  '..#www#####www#..',
  '.#wwwwwwwwwwwww#.',
  '.#wwwwwwwwwwwww#.',
  '#wwwwwwwwwwwwwww#',
  '#wwww#wwwww#wwww#',
  '#wwww#wwwww#wwww#',
  '#wwppwwwwwwwppww#',
  '#wwwwwww#wwwwwww#',
  '.#wwwwwwwwwwwww#.',
  '..#############..'
];

function chunk(name,data){
  const payload=Buffer.concat([Buffer.from(name),data]);
  let crc=0xffffffff;
  for(const byte of payload){
    crc^=byte;
    for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  const length=Buffer.alloc(4), checksum=Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE((crc^0xffffffff)>>>0);
  return Buffer.concat([length,payload,checksum]);
}

for(const [name,size,scale] of [
  ['icon-192',192,8],['icon-512',512,22],['maskable-512',512,18],['apple-touch-icon',180,8]
]){
  const left=Math.floor((size-face[0].length*scale)/2), top=Math.floor((size-face.length*scale)/2);
  const stride=1+size*3, pixels=Buffer.alloc(size*stride), header=Buffer.alloc(13);
  header.writeUInt32BE(size);header.writeUInt32BE(size,4);
  header[8]=8;header[9]=2;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const cell=face[Math.floor((y-top)/scale)]?.[Math.floor((x-left)/scale)]??'.';
    pixels.set(palette[cell],y*stride+1+x*3);
  }
  writeFileSync(new URL(name+'.png',dir),Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),
    chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))
  ]));
}
