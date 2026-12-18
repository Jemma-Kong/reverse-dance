"""Convert UTD-MHAD and MSR Action3D to local replay files. No images or finger proxies."""
from pathlib import Path
from zipfile import ZipFile
import io, json, re, sys
import numpy as np
from scipy.io import loadmat

folder = Path(sys.argv[1])
def export(out, source, name, xyz, indices, fps):
    action, person = map(int, re.search(r'a(\d+)_s(\d+)', name).groups())
    if source == "UTD":
        split = "test" if person >= 7 else "val" if person == 6 else "train"
    else:
        split = "test" if person in (2,4,6,10) else "val" if person == 8 else "train"
    data = xyz[:,indices,:3].astype(float)
    baseline = data[:,7:9,2].mean(axis=1)
    valid = (baseline > 0) & np.isfinite(data).all(axis=(1,2))
    data[:,:,0] = .5 - data[:,:,0]*.24
    data[:,:,1] = .49 - data[:,:,1]*.32
    data[:,:,2] = (data[:,:,2] - baseline[:,None])*.24
    frames = [row if ok else None for row,ok in zip(data.round(5).tolist(),valid)]
    out.write(json.dumps(dict(source=source, split=split, clip=name.split('_skeleton')[0],
        action=action, fps=fps, frames=frames),separators=(',',':'),allow_nan=False)+'\n')

with (folder/'poses.ndjson').open('w') as out:
    with ZipFile(folder/'utd.zip') as z:
        for path in sorted(z.namelist()):
            if not path.endswith('_skeleton.mat'): continue
            xyz = loadmat(io.BytesIO(z.read(path)))['d_skel'].transpose(2,0,1)
            export(out,'UTD',Path(path).stem,xyz,[0,4,8,5,9,6,10,12,16,13,17,14,18],30)
    for path in sorted(folder.glob('a*_s*_e*_skeleton3D.txt')):
        xyz = np.loadtxt(path).reshape(-1,20,4)
        export(out,'MSR',path.stem,xyz,[19,0,1,7,8,9,10,4,5,13,14,15,16],15)
