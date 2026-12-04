/* Continuous mono PCM16 capture, never monitors microphone through speakers. */
class VAiLiveRecorder extends AudioWorkletProcessor{
 constructor(){super();this.phase=0;this.sum=0;this.count=0;this.offset=0;this.block=new Int16Array(1200);}
 process(inputs){
  const input=inputs[0]?.[0];if(!input)return true;
  for(const value of input){this.sum+=value;this.count++;this.phase+=24000;if(this.phase>=sampleRate){this.phase-=sampleRate;const v=Math.max(-1,Math.min(1,this.sum/this.count));this.block[this.offset++]=Math.round(v*(v<0?32768:32767));this.sum=0;this.count=0;if(this.offset===this.block.length){const data=this.block;this.port.postMessage(data,[data.buffer]);this.block=new Int16Array(1200);this.offset=0;}}}return true;
 }
}
registerProcessor('vai-live-recorder',VAiLiveRecorder);
