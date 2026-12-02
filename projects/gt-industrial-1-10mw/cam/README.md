# CAM — processo de fabricação

Planejar processo por peça e material: matéria-prima, sobremetal, setup, fixação, ferramenta, estratégia, parâmetros, pós-processador, inspeção em processo e acabamento.

- FreeCAD Path/CAM ou cadeia equivalente para planejamento inicial.
- Pós-processador versionado por modelo de máquina, CNC, firmware e cinemática.
- Simular remoção, limites de eixo, alcance, fixação, colisões e singularidades.
- Controlar operações especiais: usinagem de ligas resistentes ao calor, furos de refrigeração, revestimentos e reparos somente com processo qualificado.
- Registrar revisão de programa, hash do G-code, setup sheet, ferramenta, lote e operador.
- Validar programa no simulador/controlador e em processo de prova aprovado antes de qualquer peça crítica.

Um toolpath gerado ou G-code sintaticamente válido não é autorização para cortar material de rotor, disco ou componente de seção quente.
