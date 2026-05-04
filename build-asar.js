const asar = require('@electron/asar');
const path = require('path');
const fs = require('fs');

const APP_DIR = 'dist/Bookstore-Portable/resources/app';
const ASAR_FILE = 'dist/Bookstore-Portable/resources/app.asar';

console.log('Creating ASAR archive...');

// Создаем ASAR архив
asar.createPackage(APP_DIR, ASAR_FILE)
  .then(() => {
    console.log('✅ ASAR archive created successfully!');
    
    // Удаляем оригинальную папку app
    console.log('Removing original app directory...');
    fs.rmSync(APP_DIR, { recursive: true, force: true });
    console.log('✅ Original directory removed!');
    console.log('✅ Build complete! Files are now protected in app.asar');
  })
  .catch(err => {
    console.error('❌ Error creating ASAR:', err);
    process.exit(1);
  });
