#pragma once
#include "controller.h"

/** Registra los 3 dispositivos de SinricPro (Leds, Pomodoro, Ambilight) sobre el controlador. */
void setupDevices(Controller &controller);

/** SinricPro.handle(). El SDK define funciones en sus headers: solo devices.cpp puede incluirlo. */
void loopDevices();
