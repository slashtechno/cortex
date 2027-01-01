-- What an account said it offers when it was last asked in a box, as JSON. Settings shows it without asking a box.
ALTER TABLE accounts ADD COLUMN offer TEXT;
