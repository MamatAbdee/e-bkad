/**
 * Konfigurasi Endpoint Backend E-BKAD (GAS-PRO-API + Aturan R11)
 * ----------------------------------------------------------------------------
 * File ini HANYA memuat GAS_URL. Dilarang menyimpan kredensial, password,
 * token, atau rahasia apa pun di file frontend.
 *
 * Cara mengisi:
 * 1. Deploy backend/Kode.gs + backend/Migrasi.gs sebagai Web App di GAS.
 * 2. Salin URL deployment berakhiran `/exec` ke variabel GAS_URL di bawah.
 * 3. Selama masih bernilai default (placeholder), aplikasi otomatis menyediakan
 *    Mode Pratinjau Lokal (IndexedDB browser) untuk uji coba & upload Excel.
 */
const GAS_URL = 'https://script.google.com/macros/s/AKfycbz4LDsFYqxd3Y8AIZW6njv5bbIs21ZtZy7eZg4MHjZEh7JRaA2oyawK56gPuaV8WqCnkA/exec';
