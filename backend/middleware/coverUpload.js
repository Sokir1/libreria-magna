// ============================================================
// middleware/coverUpload.js
// Parser binario exclusivo de POST /api/books/:id/cover.
//
// El cuerpo es la imagen cruda (no multipart): el frontend envía el
// File tal cual con su Content-Type. El tipo real se valida después
// por magic bytes en services/coverService.js, así que acá solo se
// impone el tope de 2 MB y se traduce su error a un mensaje claro.
// ============================================================
'use strict';

const express = require('express');
const { TAMANO_MAXIMO } = require('../services/coverService');

const parserPortada = express.raw({ type: () => true, limit: TAMANO_MAXIMO });

function parsearPortada(req, res, next) {
  parserPortada(req, res, (error) => {
    if (!error) return next();

    if (error.type === 'entity.too.large') {
      const cuerpo = { error: 'La portada no puede superar los 2 MB' };
      if (req.id) cuerpo.requestId = req.id;
      return res.status(413).json(cuerpo);
    }

    if (error.type === 'entity.parse.failed' || error.type === 'encoding.unsupported') {
      const cuerpo = { error: 'No se pudo leer la imagen de portada' };
      if (req.id) cuerpo.requestId = req.id;
      return res.status(400).json(cuerpo);
    }

    return next(error);
  });
}

module.exports = { parsearPortada };
