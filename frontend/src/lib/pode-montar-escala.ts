import { getCategoria, getPermissoes } from './api';

/** Quem monta a escala: o presidente e o gerente que pode criar escala. A tela só esconde; quem decide é o servidor. */
export const podeMontarEscala = (): boolean => {
  const cat = getCategoria();
  return cat === 'presidente' || (cat === 'gerente' && !!getPermissoes()?.escalas?.criar);
};
