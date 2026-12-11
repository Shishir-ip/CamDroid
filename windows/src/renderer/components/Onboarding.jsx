import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Icon from './icons.jsx';

/** First-run wizard: install phone app → connect → enable virtual camera. */
export default function Onboarding({ onDone, onEnableVcam, vcamActive, connected }) {
  const [step, setStep] = useState(0);
  const steps = [
    {
      icon: 'phone', title: 'Install CamDroid on your phone',
      body: 'Download the signed APK from GitHub releases and open it. Grant camera access — streaming starts automatically.',
      action: { label: 'Open download page', run: () => window.camdroid.openExternal('https://github.com/Shishir-ip/CamDroid/releases/latest') }
    },
    {
      icon: 'wifi', title: 'Connect — Wi-Fi or USB',
      body: 'Same Wi-Fi network: the phone appears and connects automatically. Or plug in USB (USB debugging on) for the lowest latency. To pair: Link → Pair via QR, then scan it with the phone app.',
      action: null
    },
    {
      icon: 'monitor', title: 'Enable the virtual camera',
      body: 'Turn on the virtual camera, then pick “CamDroid” in Zoom, Teams, Discord, OBS or Chrome. The first enable asks for admin rights once (camera registration).',
      action: { label: vcamActive ? 'Virtual camera is live ✓' : 'Enable virtual camera', run: onEnableVcam, disabled: vcamActive }
    }
  ];
  const s = steps[step];
  const last = step === steps.length - 1;

  return (
    <div className="onboard-backdrop">
      <motion.div className="onboard" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 320, damping: 28 }}>
        <div className="onboard-head">
          <span className="logo-mark"><Icon name="aperture" size={18} /></span>
          <b>Welcome to CamDroid</b>
          <button className="icon-btn" onClick={onDone} title="Skip setup"><Icon name="x" size={15} /></button>
        </div>
        <div className="onboard-dots">
          {steps.map((_, i) => <span key={i} className={i === step ? 'on' : i < step ? 'done' : ''} />)}
        </div>
        <AnimatePresence mode="wait">
          <motion.div key={step} className="onboard-body" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18 }}>
            <div className="onboard-icon"><Icon name={s.icon} size={30} /></div>
            <h2>{s.title}</h2>
            <p>{s.body}</p>
            {step === 1 && connected && <div className="onboard-ok"><Icon name="check" size={14} />Phone connected</div>}
            {step === 2 && vcamActive && <div className="onboard-ok"><Icon name="check" size={14} />Virtual camera live</div>}
            {s.action && (
              <button className="btn primary block" disabled={s.action.disabled} onClick={s.action.run}>
                {s.action.label}
              </button>
            )}
          </motion.div>
        </AnimatePresence>
        <div className="onboard-foot">
          <button className="btn" onClick={onDone}>Skip</button>
          <div className="spacer" />
          {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}>Back</button>}
          <button className="btn primary" onClick={() => last ? onDone() : setStep(step + 1)}>
            {last ? 'Finish' : 'Next'}
          </button>
        </div>
      </motion.div>
    </div>
  );
}