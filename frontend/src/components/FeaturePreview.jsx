const foundationItems = [
  { number: '01', title: 'A workspace-first home', detail: 'One clear place for your team to get oriented.', icon: '⌂' },
  { number: '02', title: 'A foundation that connects', detail: 'The interface is already talking to the Syncora API.', icon: '↗' },
  { number: '03', title: 'Built in thoughtful steps', detail: 'Collaboration and meetings arrive in their own phases.', icon: '✳' },
];

export default function FeaturePreview() {
  return (
    <div className="preview-list">
      {foundationItems.map((item) => (
        <article className="preview-item" key={item.number}>
          <span className="preview-item__number">{item.number}</span>
          <span className="preview-item__icon" aria-hidden="true">{item.icon}</span>
          <span className="preview-item__copy"><strong>{item.title}</strong><small>{item.detail}</small></span>
          <span className="preview-item__arrow" aria-hidden="true">↗</span>
        </article>
      ))}
    </div>
  );
}
