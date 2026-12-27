/****************************************************/
/***- Basic units -***/
mm =    1;
cm =   (10 * mm);    // [10]
dm =  (100 * mm);
m  = (1000 * mm);

inch = (25.4 * mm);
mils = (inch/1000);


/***- Metric screws -***/
M3  =  (3*mm);       // [3]
M4  =  (4*mm);
M5  =  (5*mm);
M6  =  (6*mm);
M8  =  (8*mm);
M10 = (10*mm);
M12 = (12*mm);

/***- F5 safe -***/
eps = (0.01*mm); // When a small distance is needed to overlap shapes for boolean cutting, etc.

/***- axis -***/
X = [1, 0, 0];
Y = [0, 1, 0];
Z = [0, 0, 1];

/****************************************************/
