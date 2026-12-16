import React from "react";
import { Eyebrow } from "@/components/marketing/parts";

// "What your learners save": the centred section head and each level's discount (the admin's, data/skillSaver.js) as stat cards;
// nothing while no level has a discount.
export default function SkillSaverResults({ results: r }) {
  if (!r.items.length) return null;
  return (
    <section className="fb-section -white" aria-labelledby="rt-ss-results-h">
      <div className="container">
        <div className="fb-head -center">
          <Eyebrow>{r.eyebrow}</Eyebrow>
          <h2 className="fb-title" id="rt-ss-results-h">{r.title}</h2>
          <p className="fb-lede">{r.text}</p>
        </div>
        <ul className="rt-ss__results">
          {r.items.map((x) => (
            <li key={x.label}>
              <strong>{x.value}</strong>
              <span>{x.label}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
