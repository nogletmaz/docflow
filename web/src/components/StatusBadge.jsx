// Веб-интерфейс: отметка статуса документа
import React from 'react';

export default function StatusBadge({ status, name }) {
  return <span className={`badge st-${status}`}>{name}</span>;
}
