/* Isolated microphone PCM capture; no audible monitoring and no network I/O. */
class VAiVoiceRecorder extends AudioWorkletProcessor {
 constructor(){super();this.block=new Int16Array(2048);this.offset=0;this.total=0;this.max=20*sampleRate;this.finished=false;this.port.onmessage=e=>{if(e.data==='finish')this.finish();};}
 flush(){if(!this.offset)return;const data=this.block.slice(0,this.offset);this.port.postMessage({samples:data},[data.buffer]);this.offset=0;}
 finish(){if(this.finished)return;this.finished=true;this.flush();this.port.postMessage({done:true});}
 process(inputs){if(this.finished)return false;const channel=inputs[0]?.[0];if(!channel)return true;for(const v of channel){if(this.total>=this.max){this.finish();return false;}this.block[this.offset++]=Math.round(Math.max(-1,Math.min(1,v))*32767);this.total++;if(this.offset===this.block.length)this.flush();}return true;}
}
registerProcessor('vai-voice-recorder',VAiVoiceRecorder);
