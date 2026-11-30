import React from 'react';
import { parseOverbarLabel } from '../core/labelFormat';

/**
 * Renders text with KiCad-style `~{SIGNAL}` active-low overbar markup in HTML/React.
 */
export const OverbarText: React.FC<{ text: string }> = ({ text }) => {
  if (!text.includes('~{')) return <>{text}</>;
  const segments = parseOverbarLabel(text);
  return (
    <>
      {segments.map((seg, i) =>
        seg.overbar ? (
          <span key={i} className="overbar-seg">
            {seg.text}
          </span>
        ) : (
          <React.Fragment key={i}>{seg.text}</React.Fragment>
        ),
      )}
    </>
  );
};

/**
 * Renders text children (`<tspan>`) with KiCad-style `~{SIGNAL}` overbar markup inside an SVG `<text>`.
 */
export const SvgOverbarSpans: React.FC<{ text: string }> = ({ text }) => {
  if (!text.includes('~{')) return <>{text}</>;
  const segments = parseOverbarLabel(text);
  return (
    <>
      {segments.map((seg, i) =>
        seg.overbar ? (
          <tspan key={i} textDecoration="overline">
            {seg.text}
          </tspan>
        ) : (
          <tspan key={i}>{seg.text}</tspan>
        ),
      )}
    </>
  );
};
