#!/usr/bin/env python3
"""Mandel-Agol+TRICERATOPS v1"""
import argparse,hashlib,io,json,math as M,time,warnings as W
from datetime import datetime as DT,timezone as TZ
from pathlib import Path
import numpy as N,pandas as P,requests,scipy.integrate as si,urllib3
si.trapz=getattr(si,"trapz",si.trapezoid);W.filterwarnings("ignore");urllib3.disable_warnings()
from astropy.io import fits
from astropy.wcs import WCS
from scipy.optimize import minimize
import batman as B,emcee,triceratops as trp,triceratops.funcs as tf,triceratops.triceratops as tr

G,RS,rd,F,sq,pi,A=6.67430e-8,109.076,round,float,M.sqrt,M.pi,lambda x,d=float:N.asarray(x,d)
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()

def cln(x):
 if isinstance(x,(N.bool_,bool)):return bool(x)
 if isinstance(x,(N.floating,float)):return None if M.isnan(F(x)) or M.isinf(F(x)) else F(x)
 return int(x) if isinstance(x,(N.integer,int)) else({str(k):cln(v) for k,v in x.items()} if isinstance(x,dict) else([cln(v) for v in x] if isinstance(x,(list,tuple,N.ndarray)) else x))

def ld(te,lg):
 df=P.read_csv(Path(trp.__file__).resolve().parent/"data/ldc_tess.csv");df=df[df.Z==0.]
 te,lg=F(N.clip(te if N.isfinite(te) else 4500.,df.Teff.min(),df.Teff.max())),F(N.clip(lg if N.isfinite(lg) else 4.5,df.logg.min(),df.logg.max()))
 r=df.iloc[int(N.argmin(((df.Teff-te)/500.)**2+((df.logg-lg)/0.5)**2))];return F(r.aLSM),F(r.bLSM)

def ffits(dirs,tic,secs):
 lc,tp,t16={},{},f"{tic:016d}"
 for d in dirs:
  for p in(sorted(d.rglob("*.fits")) if d.exists() else []):
   n=p.name.lower()
   if t16 not in n and str(tic) not in n:continue
   s=next((x for x in secs if f"s{x:04d}" in n),None)
   if s is None:continue
   if n.endswith("_lc.fits"):lc.setdefault(s,p)
   elif n.endswith("_tp.fits"):tp.setdefault(s,p)
 return lc,tp

def llc(p,kp,kt0,kdh):
 with fits.open(p) as h:
  h0,h1,d=h[0].header,h[1].header,h[1].data
  t=A(d["TIME"])+F(h1.get("BJDREFI",2457000))+F(h1.get("BJDREFF",0.))
  f,e,q=A(d["PDCSAP_FLUX"]),A(d["PDCSAP_FLUX_ERR"]),A(d["QUALITY"],int)
  m=N.isfinite(t)&N.isfinite(f)&N.isfinite(e)&(e>0)&(q==0);t,f,e=t[m],f[m],e[m]
  md=F(N.nanmedian(f));f,e=f/md,e/md
  if kp>0 and kt0>0:km=N.abs(((t-kt0+0.5*kp)%kp)-0.5*kp)>(0.75*kdh/24.);t,f,e=t[km],f[km],e[km]
  dt=F(N.median(N.diff(t))) if len(t)>5 else 0.001389;gf=lambda k:F(h0[k]) if h0.get(k) else None
  return t,f,e,{"te":gf("TEFF"),"r":gf("RADIUS"),"lg":gf("LOGG"),"dt":dt,"ss":1 if dt<0.003 else(5 if dt<0.01 else 15),"n":len(t)}

def bp_(t0,per,k,a,inc,u):
 bp=B.TransitParams();bp.t0,bp.per,bp.rp,bp.a,bp.inc,bp.ecc,bp.w,bp.u,bp.limb_dark=t0,per,k,a,inc,0.,90.,u,"quadratic";return bp

def gwins(sd,per,t0,dh):
 dd,hw,wins,fdt,ff,fe=dh/24.,max(3.5*dh/24.,0.25),[],[],[],[]
 for t,f,e,m in sd:
  if len(t)<10:continue
  for k in range(int(M.floor((t[0]-t0)/per))-1,int(M.ceil((t[-1]-t0)/per))+2):
   tc=t0+k*per;wm=N.abs(t-tc)<=hw
   if wm.sum()<8:continue
   tw,fw,ew=t[wm],f[wm],e[wm];dt=tw-tc;im,om=N.abs(dt)<=0.6*dd,N.abs(dt)>=0.75*dd
   if im.sum()<2 or om.sum()<5:continue
   sw=1./ew[om];c=N.linalg.lstsq(N.c_[N.ones(om.sum()),dt[om]]*sw[:,None],fw[om]*sw,rcond=None)[0];bs=c[0]+c[1]*dt
   if not N.all(bs>0.5):continue
   fn,en=fw/bs,ew/bs;ok=(fn-1.)<5.*max(1e-5,F(N.median(N.abs(fn[om]-1.))*1.4826));tw,dt,fn,en=tw[ok],dt[ok],fn[ok],en[ok]
   tm=B.TransitModel(bp_(t0,per,0.03,15.,89.,[0.3,0.3]),tw,supersample_factor=m["ss"],exp_time=m["dt"])
   wins.append({"t":tw,"dt":dt,"f":fn,"e":en,"tm":tm});fm=N.abs(dt)<=2.5*dd;fdt.append(dt[fm]);ff.append(fn[fm]);fe.append(en[fm])
 if not wins:raise RuntimeError("No transit windows.")
 return wins,N.concatenate(fdt),N.concatenate(ff),N.concatenate(fe)

def fit_ma(wins,per,t0,dh,rs0,slr,r_s,u10,u20,dep0):
 ps,dt0l,npts=per*86400.,max(0.04,0.55*dh/24.),sum(len(w["t"]) for w in wins)
 lr0,k0=M.log10(max(0.05,rs0)),F(N.clip(sq(max(1e-5,dep0)),0.008,0.25))
 q10=F(N.clip((u10+u20)**2,0.02,0.98));q20=F(N.clip(u10/(2.*sq(q10)),0.02,0.98))
 def wls(lj,bp=None):
  j2,ll=M.exp(2.*lj),0.
  for w in wins:
   m=w["tm"].light_curve(bp) if bp is not None else N.ones_like(w["dt"])
   v=w["e"]**2+j2;iv=1./v;x0,x1=m,m*w["dt"]
   a0,a1,a2=F(N.sum(iv*x0*x0)),F(N.sum(iv*x0*x1)),F(N.sum(iv*x1*x1));d=a0*a2-a1*a1
   if d<=1e-20:return -N.inf
   y0,y1=F(N.sum(iv*x0*w["f"])),F(N.sum(iv*x1*w["f"]))
   r=w["f"]-((a2*y0-a1*y1)/d*x0+(-a1*y0+a0*y1)/d*x1);ll+=-0.5*F(N.sum(r*r*iv+N.log(2.*pi*v)))
  return ll
 def ell(th,gr=False):
  k,b,lr,dt0,q1,q2,lj=th
  if not(0.003<k<0.45 and 0.<=b<1.+k and -2.2<lr<2.2 and abs(dt0)<dt0l and 0.001<q1<0.999 and 0.001<q2<0.999 and -11.<lj<-3.):return -N.inf
  if gr and b<(1.-k):return -N.inf
  ars=((G*(10.**lr)*ps*ps)/(3.*pi))**(1./3.)
  if ars<=1.05 or b>=ars:return -N.inf
  s1=sq(q1);return wls(lj,bp_(t0+dt0,per,k,ars,M.degrees(M.acos(b/ars)),[2.*s1*q2,s1*(1.-2.*q2)]))
 def lp(th):
  ll=ell(th)
  if not N.isfinite(ll):return -N.inf
  s1=sq(th[4]);return ll-0.5*(((2.*s1*th[5]-u10)/0.1)**2+((s1*(1.-2.*th[5])-u20)/0.1)**2+(th[2]-lr0)**2)
 mn=lambda fn,x0,it=900:minimize(fn,x0,method="Nelder-Mead",options={"maxiter":it})
 ll_fl=-F(mn(lambda x:-wls(x[0]),[-8.5],300).fun)
 xm=min((mn(lambda x:-lp(x),[k0,bs,lr0+lo,0.,q10,q20,-8.5]) for bs,lo in [(0.25,0.),(0.65,0.),(0.88,-0.3)]),key=lambda r:r.fun).x
 ll_m=ell(xm);ll_g=ell(mn(lambda x:-(ell(x,True) if N.isfinite(ell(x,True)) else -1e12),[max(k0*1.4,0.04),1.,lr0-0.3,xm[3],q10,q20,xm[6]],600).x,True)
 rng,sc,pw=N.random.default_rng(42),A([0.002,0.06,0.08,0.0008,0.04,0.04,0.2]),[]
 for _ in range(28):
  c=xm.copy()
  for _ in range(200):
   ca=xm+rng.normal(0,1,7)*sc
   if N.isfinite(lp(ca)):c=ca;break
  pw.append(c)
 smp=emcee.EnsembleSampler(28,7,lp);st=smp.run_mcmc(A(pw),180,progress=0);smp.reset();smp.run_mcmc(st,360,progress=0)
 fl=smp.get_chain(flat=True);ks,bs,lrs,dt0s,q1s,q2s=fl[:,:6].T
 rhos=10.**lrs;arss=((G*rhos*ps*ps)/(3.*pi))**(1./3.)
 qs=lambda a:(lambda p:(F(p[1]),F(p[2]-p[1]),F(p[1]-p[0])))(N.percentile(a,[16,50,84]))
 km,khi,klo=qs(ks);bm,bhi,blo=qs(bs);lrm,lrhi,lrlo=qs(lrs);rm,rhi,rlo=qs(rhos);am,_,_=qs(arss)
 u1m,_,_=qs(2.*N.sqrt(q1s)*q2s);u2m,_,_=qs(N.sqrt(q1s)*(1.-2.*q2s));dm,dhi,dlo=qs(dt0s)
 s1,s2=max(0.,(1.+km)**2-bm**2),max(0.,(1.-km)**2-bm**2);as_=lambda z:(per*24./pi)*M.asin(min(0.999,sq(z)/max(1.01,am)))
 t14,t23=as_(s1),(as_(s2) if s2>0 else 0.)
 upr,zr=F(N.mean(bs<(1.-ks))),abs(lrm-lr0)/M.hypot(max(0.05,0.5*(lrhi+lrlo)),slr)
 dbf,dbv=2.*(ll_m-ll_fl)-6.*M.log(max(2,npts)),(2.*(ll_m-ll_g) if N.isfinite(ll_g) else None)
 dhg=N.linspace(-max(2.2*dh,3.),max(2.2*dh,3.),121)
 bpm=bp_(t0+dm,per,km,am,M.degrees(M.acos(min(0.9999,bm/max(1.01,am)))),[u1m,u2m])
 cppm=(B.TransitModel(bpm,t0+dm+dhg/24.).light_curve(bpm)-1.)*1e6
 gd,gs,gb=("pass" if zr<=2.5 else("warn" if zr<=3.5 else "fail")),("pass" if upr>=0.5 and bm<0.9 else("fail" if upr<0.15 or bm>=0.95 else "warn")),("pass" if dbf>=25. else "fail")
 mv="fail" if "fail" in(gd,gs,gb) else("warn" if "warn" in(gd,gs) else "pass")
 r3,r4,r5,r6=lambda v:rd(v,3),lambda v:rd(v,4),lambda v:rd(v,5),lambda v:rd(v,6)
 return {"verdict":mv,"rpOverRs":r5(km),"rpOverRsErrHi":r5(khi),"rpOverRsErrLo":r5(klo),"rpRearth":r3(km*r_s*RS),"rpRearthErr":r3(0.5*(khi+klo)*r_s*RS),"impactParamB":r4(bm),"bErrHi":r4(bhi),"bErrLo":r4(blo),"aOverRs":r3(am),"rhoTransitGcm3":r3(rm),"rhoTransitErrHi":r3(rhi),"rhoTransitErrLo":r3(rlo),"rhoStarGcm3":r3(rs0),"zRho":rd(zr,2),"uShapeProb":r4(upr),"t14Hours":r3(t14),"t23OverT14":r3(t23/t14) if t14 else 0.,"u1":r3(u1m),"u2":r3(u2m),"u1Prior":r3(u10),"u2Prior":r3(u20),"t0RefinedBjd":r6(t0+dm),"dt0ErrHours":r4(0.5*(dhi+dlo)*24.),"deltaBicFlat":rd(dbf,1),"deltaBicVshape":rd(dbv,1) if dbv is not None else None,"nWindows":len(wins),"nCadences":npts,"mcmcSamples":len(fl),"gates":{"density":gd,"shape":gs,"bic":gb},"curve":{"phase":[r6(F(x/24./per)) for x in dhg],"dtHours":[r3(F(x)) for x in dhg],"modelPpm":[rd(F(y),1) for y in cppm]}}

def gtri(tic,ra,dec,cd):
 cd.mkdir(parents=True,exist_ok=True);cp=cd/f"tic_{tic}_trilegal.csv"
 if cp.exists() and cp.stat().st_size>500:return cp
 u,vf=tf.query_TRILEGAL(ra,dec,0,True),True
 if not u:u,vf=tf.query_TRILEGAL(ra,dec,0,False),False
 if not u:return None
 for _ in range(18):
  r=requests.get(u,verify=vf,timeout=25)
  if "#TRILEGAL normally terminated" in r.text:
   df=P.read_csv(io.StringIO("\n".join(l for l in r.text.splitlines() if l.strip() and not l.startswith("#TRILEGAL"))),sep=r"\s+")
   P.concat([df,df.tail(2)],ignore_index=1).to_csv(cp,index=0);return cp
  time.sleep(6)
 return None

def rtri(tic,per,dep_f,fdt,ff,fe,apf,cd,nt,nd,mul,cc,cf,expt,hm):
 tgt=tr.target(ID=tic,sectors=A([],int),search_radius=10,trilegal_fname="__WAIT__")
 tcsv=gtri(tic,F(tgt.stars.ra.values[0]),F(tgt.stars.dec.values[0]),cd)
 tgt.trilegal_fname,tgt.trilegal_url=(str(tcsv) if tcsv else None),None
 ras,decs,pcs,c0s,r0s,aps,asecs=tgt.stars.ra.values,tgt.stars.dec.values,[],[],[],[],[]
 for sec in sorted(apf):
  with fits.open(apf[sec]) as h:
   ap,hdr=A(h[2].data,int),h[2].header;c0,r0=F(hdr.get("CRVAL1P",0)),F(hdr.get("CRVAL2P",0))
   px,py=WCS(hdr).all_world2pix(ras,decs,0);rows,cols=N.where((ap&2)>0)
   if not len(rows):continue
   pcs.append(N.c_[c0+px,r0+py]);c0s.append(c0);r0s.append(r0);aps.append(N.c_[c0+cols,r0+rows]);asecs.append(sec)
 if not aps:raise RuntimeError("No SPOC apertures.")
 tgt.pix_coords,tgt.col0s,tgt.row0s=pcs,c0s,r0s;s0=tgt.stars.iloc[0];gv=lambda k,df:F(s0[k]) if N.isfinite(s0[k]) else df
 rs,te=gv("rad",hm["r"] or 1.),gv("Teff",hm["te"] or 5500.)
 ms=gv("mass",(10.**((hm["lg"] or 4.44)-4.438))*rs*rs)
 for k,v in [("mass",ms),("rad",rs),("Teff",te),("plx",gv("plx",1.))]:
  if not N.isfinite(tgt.stars.loc[0,k]):tgt.stars.loc[0,k]=v
 tgt.calc_depths(tdepth=F(dep_f),all_ap_pixels=aps)
 o=N.argsort(fdt);td,fd,ed=fdt[o],ff[o],fe[o]
 if len(td)>220:
  eg,bt,bf,be=N.linspace(td[0],td[-1],181),[],[],[]
  for a,b in zip(eg[:-1],eg[1:]):
   m=(td>=a)&(td<b)
   if not m.sum():continue
   w=1./(ed[m]**2);bt.append(F(N.mean(td[m])));bf.append(F(N.sum(w*fd[m])/N.sum(w)));be.append(1./sq(F(N.sum(w))))
  td,fd,ed=A(bt),A(bf),A(be)
 ferr,ns,fpps,nfpps,degs,sacc=F(N.median(ed)),(10 if expt<0.003 else 20),[],[],[],{}
 for _ in range(nt):
  tgt.calc_probs(time=td,flux_0=fd,flux_err_0=ferr,P_orb=per,contrast_curve_file=cc,filt=cf,N=nd,exptime=expt,nsamples=ns,verbose=0)
  fpps.append(F(tgt.FPP));nfpps.append(F(tgt.NFPP));degs.append(bool(getattr(tgt,"FPP_degenerate",False)))
  for _,rw in tgt.probs.iterrows():sacc[str(rw.scenario)]=sacc.get(str(rw.scenario),0.)+F(rw.prob)
 fm,fs,nm,nsd=F(N.mean(fpps)),F(N.std(fpps)),F(N.mean(nfpps)),F(N.std(nfpps))
 smean={k:rd(v/nt,6) for k,v in sorted(sacc.items(),key=lambda kv:-kv[1])}
 bst=lambda f,K:F(f/(f+K*(1.-f))) if 0.<=f<1. else F(f)
 fm20,fm50=(bst(fm,20.) if mul else None),(bst(fm,50.) if mul else None);feff=fm20 if mul else fm
 r6=lambda v:rd(v,6) if v is not None else None
 near=[{"ticId":str(r.ID),"tmag":rd(F(r.Tmag),2),"sepArcsec":rd(F(r["sep (arcsec)"]),2),"fluxRatio":rd(F(r.fluxratio),5),"reqDepthPpm":rd(F(r.tdepth)*1e6,1) if F(r.tdepth)>0 else 0.} for _,r in tgt.stars.head(8).iterrows()]
 gt=lambda v,a,b:"pass" if v<a else("warn" if v<b else "fail")
 return {"fppRawMean":r6(fm),"fppRawStd":r6(fs),"nfppMean":r6(nm),"nfppStd":r6(nsd),"multiPlanet":bool(mul),"fppMulti20":r6(fm20),"fppMulti50":r6(fm50),"anyDegenerate":any(degs),"nTrials":nt,"nDrawsPerTrial":nd,"apertureSectors":asecs,"trilegalUsed":tcsv is not None,"trilegalSha256":sha(tcsv) if tcsv else None,"contrastCurve":Path(cc).name if cc else None,"contrastFilter":cf if cc else None,"scenarios":smean,"nearbyStars":near,"gates":{"nfpp":gt(nm,0.001,0.01),"fppRaw":gt(fm,0.015,0.15),"fppEffective":gt(feff,0.015,0.15)},"starTic":{"massMsun":rd(ms,4),"radRsun":rd(rs,4),"teffK":rd(te,1)}}

def main():
 ap=argparse.ArgumentParser()
 for s in "--tic:i --label:s: --sectors:s --fits-dir:s --p:f --t0:f --dur-h:f --known-p:f:0 --known-t0:f:0 --known-dur-h:f:3.5 --contrast-curve:s: --contrast-filt:s:TESS --trilegal-cache-dir:s: --n-trials:i:10 --n-draws:i:250000 --out:s".split():
  p=s.split(":");t={"i":int,"f":F,"s":str}[p[1]];ap.add_argument(p[0],type=t,default=t(p[2]) if len(p)>2 else None,required=len(p)==2)
 ap.add_argument("--multi-planet",action="store_true");a=ap.parse_args();out=Path(a.out);out.mkdir(parents=True,exist_ok=True)
 cd=Path(a.trilegal_cache_dir) if a.trilegal_cache_dir else out.parent/"trilegal_cache"
 lc,tp=ffits([Path(p.strip()) for p in a.fits_dir.split(",") if p.strip()],a.tic,[int(s) for s in a.sectors.split(",") if s.strip()])
 if not lc:raise RuntimeError(f"No _lc.fits for TIC {a.tic}")
 apf,sd,ins={s:tp.get(s,lc[s]) for s in sorted(lc)},[],[]
 mi=lambda p,s,pr:{"uri":f"mast:TESS/product/{p.name}","sha256":sha(p),"sector":s,"timeSystem":"BJD_TDB","fluxProvenance":pr}
 for s in sorted(lc):t,f,e,m=llc(lc[s],a.known_p,a.known_t0,a.known_dur_h);sd.append((t,f,e,m));ins.append(mi(lc[s],s,f"_lc ({m['n']})"))
 for s in sorted(tp):ins.append(mi(tp[s],s,"_tp"))
 wins,fdt,ff,fe=gwins(sd,a.p,a.t0,a.dur_h);dep0=F(N.clip(1.-N.median(ff[N.abs(fdt)<=0.45*a.dur_h/24.]),1e-4,0.25))
 cc=a.contrast_curve if a.contrast_curve and Path(a.contrast_curve).exists() else None
 tri=rtri(a.tic,a.p,dep0,fdt,ff,fe,apf,cd,a.n_trials,a.n_draws,a.multi_planet,cc,a.contrast_filt,F(N.median([m["dt"] for _,_,_,m in sd])),sd[0][3])
 ms,rs=tri["starTic"]["massMsun"],tri["starTic"]["radRsun"] or sd[0][3]["r"] or 0.7
 te,lg=tri["starTic"]["teffK"] or sd[0][3]["te"] or 4500.,sd[0][3]["lg"] or(4.438+M.log10(ms/(rs*rs)))
 rs0=1.408*ms/(rs**3);u10,u20=ld(te,lg);ma=fit_ma(wins,a.p,a.t0,a.dur_h,rs0,0.15,rs,u10,u20,dep0)
 feff=tri["fppMulti20"] if a.multi_planet else tri["fppRawMean"]
 val=not tri["anyDegenerate"] and tri["nfppMean"]<0.001 and feff is not None and feff<0.015 and ma["verdict"]!="fail"
 ver=("VALIDATED_MULTIPLICITY" if a.multi_planet and tri["fppRawMean"]>=0.015 else "STATISTICALLY_VALIDATED") if val else("LIKELY_FALSE_POSITIVE" if tri["fppRawMean"]>=0.5 or tri["nfppMean"]>=0.1 or ma["verdict"]=="fail" else "CANDIDATE_UNVALIDATED")
 csha,utc,lbl,sn=sha(Path(__file__).resolve()),DT.now(TZ.utc).isoformat(),a.label or f"TIC {a.tic}",Path(__file__).name
 wj=lambda fn,o:(out/fn).write_text(json.dumps(cln(o),separators=(",",":"),allow_nan=False)+"\n")
 wj("run-log.json",{"format":"exo.stat-validation.v1","utc":utc,"ticId":str(a.tic),"label":lbl,"codeSha256":csha,"script":sn,"periodDays":a.p,"epochBjdTdb":a.t0,"durationHours":a.dur_h,"sectors":sorted(lc),"multiPlanet":a.multi_planet,"verdict":ver,"statValidated":val,"star":{"teff":te,"radRsun":rs,"massMsun":ms,"logg":rd(lg,3),"rhoStarGcm3":rd(rs0,3)},"mandelAgol":ma,"triceratops":tri,"inputs":ins})
 mt=f",m20={tri['fppMulti20']:.5f},m50={tri['fppMulti50']:.5f}" if a.multi_planet else ""
 vc=lambda n,st,sm:{"name":n,"status":st,"summary":sm}
 wj("evidence.json",{"format":"motive.exoplanet.evidence.v1","protocolVersion":"motive.exoplanet-hunting.pilot.v1","dataKind":"observational","target":{"ticId":str(a.tic)},"taskKind":"false-positive-review","inputs":ins,"method":{"code":{"name":sn,"version":"1.0.0","sha256":csha},"commands":[f"python {sn} --tic {a.tic} --sectors {a.sectors} --p {a.p} --t0 {a.t0} --dur-h {a.dur_h}"]},"candidate":{"periodDays":a.p,"epochBjdTdb":ma["t0RefinedBjd"],"durationHours":ma["t14Hours"],"depthPpm":rd((ma["rpOverRs"]**2)*1e6,1),"rpRearth":ma["rpRearth"]},"vettingChecks":[vc("mandel-agol-density",ma["gates"]["density"],f"rho={ma['rhoTransitGcm3']}/{ma['rhoStarGcm3']} z={ma['zRho']}s"),vc("mandel-agol-shape",ma["gates"]["shape"],f"b={ma['impactParamB']} k={ma['rpOverRs']} P(U)={ma['uShapeProb']:.3f}"),vc("triceratops-nfpp",tri["gates"]["nfpp"],f"NFPP={tri['nfppMean']:.5f}+/-{tri['nfppStd']:.5f}"),vc("triceratops-fpp",tri["gates"]["fppEffective"],f"FPP={tri['fppRawMean']:.5f}{mt}")],"summary":f"{lbl} ({ver}): MA k={ma['rpOverRs']} b={ma['impactParamB']} rho={ma['rhoTransitGcm3']} z={ma['zRho']}s P(U)={ma['uShapeProb']:.2f}; FPP={tri['fppRawMean']:.5f}{mt} NFPP={tri['nfppMean']:.5f}.","limitations":["Not mass confirmation.","No CC." if not cc else f"CC:{Path(cc).name}.","Multi-planet boost on FPP only." if a.multi_planet else "Single-planet."],"nextSteps":["AO/speckle & EPRV."]})
 print(f"[STAT-VAL] {lbl}->{ver}|b={ma['impactParamB']} rho={ma['rhoTransitGcm3']}/{ma['rhoStarGcm3']} z={ma['zRho']}s P(U)={ma['uShapeProb']:.2f}|FPP={tri['fppRawMean']:.5f} m20={tri['fppMulti20']} NFPP={tri['nfppMean']:.5f}")
if __name__=="__main__":main()
