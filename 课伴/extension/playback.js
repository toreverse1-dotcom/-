export const limits=[16,2,1.75,1.5,1.25,1,0];
export const intervals=[0.25,0.5,1,2,3,4,6,8,12,20,30,45,60];

export function playbackPrefs(values={}) {
  return {
    speedLimit:limits.includes(values.speedLimit)?values.speedLimit:16,
    autoRead:values.autoRead!==false, motion:values.motion!==false,
    readSeconds:intervals.includes(values.readSeconds)?values.readSeconds:8
  };
}

