type Player = {
  playVideo(): void; pauseVideo(): void; seekTo(seconds:number, allowSeekAhead:boolean):void;
  getCurrentTime():number; getDuration():number; getAvailablePlaybackRates():number[];
  getPlaybackRate():number; setPlaybackRate(rate:number):void; destroy():void;
};
type PlayerOptions = { videoId:string; width:string; height:string; playerVars:Record<string,string|number>; events:Record<string,(event:{target:Player;data:number})=>void> };
type Youtube = { Player: new (element:HTMLElement,options:PlayerOptions)=>Player };
type YoutubeWindow = Window & {YT?:Youtube;onYouTubeIframeAPIReady?:()=>void};
let loader:Promise<Youtube>|undefined;
export function loadYoutube() {
  const host=window as YoutubeWindow;
  if(host.YT?.Player) return Promise.resolve(host.YT);
  if(loader) return loader;
  loader=new Promise<Youtube>((resolve,reject)=>{
    const script=document.createElement('script');
    const previous=host.onYouTubeIframeAPIReady;
    const cleanup=()=>{clearTimeout(timer);host.onYouTubeIframeAPIReady=previous;};
    const fail=()=>{cleanup();script.remove();loader=undefined;reject(new Error('YouTube player unavailable. Retry when connected.'));};
    const timer=window.setTimeout(fail,15000);
    host.onYouTubeIframeAPIReady=()=>{cleanup();previous?.();if(host.YT?.Player)resolve(host.YT);else fail();};
    script.src='https://www.youtube.com/iframe_api';
    script.onerror=fail;
    document.head.append(script);
  });
  return loader;
}
export type { Player };
